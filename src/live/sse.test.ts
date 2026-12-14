import { describe, expect, it } from 'vitest';
import { createSseParser, parseSse } from './sse';

describe('parseSse', () => {
  it('splits complete frames and keeps the partial tail', () => {
    const { frames, rest } = parseSse('event: ops\ndata: {"a":1}\n\n: ping\n\nevent: hel');
    expect(frames).toEqual([{ event: 'ops', data: '{"a":1}' }]);
    expect(rest).toBe('event: hel');
  });

  it('joins multi-line data and defaults the event name', () => {
    expect(parseSse('data: one\ndata: two\n\n').frames).toEqual([{ event: 'message', data: 'one\ntwo' }]);
  });

  it('handles CRLF line endings', () => {
    expect(parseSse('event: x\r\ndata: 1\r\n\r\n').frames).toEqual([{ event: 'x', data: '1' }]);
  });
});

describe('createSseParser', () => {
  const pushAll = (chunks: string[]) => {
    const p = createSseParser();
    return chunks.flatMap((c) => p.push(c));
  };

  it('gives the same frames however the stream is chunked', () => {
    const stream = 'event: hello\ndata: {"doc":1}\n\n: ping\n\nevent: ops\ndata: {"seq":2}\n\n';
    const whole = pushAll([stream]);
    expect(whole).toEqual([{ event: 'hello', data: '{"doc":1}' }, { event: 'ops', data: '{"seq":2}' }]);
    expect(pushAll(stream.split(''))).toEqual(whole);
    expect(pushAll([stream.slice(0, 13), stream.slice(13, 29), stream.slice(29)])).toEqual(whole);
  });

  it('handles a \\r\\n split across two chunks', () => {
    expect(pushAll(['event: x\r', '\ndata: 1\r\n\r', '\n'])).toEqual([{ event: 'x', data: '1' }]);
  });

  it('reads one very large frame in small chunks in linear time', () => {
    const big = `event: hello\ndata: ${'x'.repeat(25_000_000)}\n\n`;
    const p = createSseParser();
    const t0 = performance.now();
    const frames: unknown[] = [];
    for (let i = 0; i < big.length; i += 16_384) frames.push(...p.push(big.slice(i, i + 16_384)));
    const ms = performance.now() - t0;
    expect(frames).toHaveLength(1);
    // Re-scanning the whole buffer per chunk took about 6 s here.
    expect(ms).toBeLessThan(1500);
  });
});
