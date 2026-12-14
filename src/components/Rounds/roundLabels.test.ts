import { describe, expect, it } from 'vitest';
import type { RoundDiagram, RoundSummary } from '../../api/rounds';
import {
  badgeText, coderStatusLabel, everyoneSubmitted, finalizeMessage, membersNotInRound, reopenMessage, roundCountsLabel,
  backToCodingMessage, canDeleteRound, deleteRoundMessage, practiceCodingText, startReviewMessage, uncodedSubmitMessage, unsubmittedNames,
  aspectLabel, changeTag, changesButtonText, uncheckedLabel, uncheckedNames,
} from './roundLabels';

const diagram = (over: Partial<RoundDiagram> = {}): RoundDiagram => ({
  diagramId: 1, title: 'Episode 4', state: 'coding', unlockedBy: null, totalMoves: 31, coders: [], ...over,
});

const round = (over: Partial<RoundSummary> = {}): RoundSummary => ({
  id: 7, name: 'Week 1', createdAt: '2026-12-07 10:00:00', createdBy: 'Tester',
  coders: [
    { userId: 1, displayName: 'Ana', removed: false },
    { userId: 2, displayName: 'Ben', removed: false },
    { userId: 3, displayName: 'Cy', removed: true },
  ],
  diagrams: [],
  ...over,
});

describe('coderStatusLabel', () => {
  it('nothing coded → not started', () => {
    expect(coderStatusLabel({ userId: 1, coded: 0, submitted: false }, 31)).toBe('not started');
  });

  it('some coded → in progress with the count', () => {
    expect(coderStatusLabel({ userId: 1, coded: 12, submitted: false }, 31)).toBe('in progress · 12 of 31');
  });

  it('submitted wins, even with nothing coded', () => {
    expect(coderStatusLabel({ userId: 1, coded: 31, submitted: true }, 31)).toBe('submitted');
    expect(coderStatusLabel({ userId: 1, coded: 0, submitted: true }, 31)).toBe('submitted');
  });
});

describe('roundCountsLabel', () => {
  it('counts diagrams still in the round and active coders', () => {
    const r = round({ diagrams: [diagram(), diagram({ diagramId: 2, state: 'removed' }), diagram({ diagramId: 3, state: 'finalized' })] });
    expect(roundCountsLabel(r)).toBe('2 diagrams · 2 coders');
  });

  it('uses the singular for one', () => {
    const r = round({ coders: [{ userId: 1, displayName: 'Ana', removed: false }], diagrams: [diagram()] });
    expect(roundCountsLabel(r)).toBe('1 diagram · 1 coder');
  });
});

describe('everyoneSubmitted / unsubmittedNames', () => {
  const r = round();

  it('true only when every coder of the diagram has submitted', () => {
    expect(everyoneSubmitted(diagram({ coders: [
      { userId: 1, coded: 31, submitted: true }, { userId: 2, coded: 30, submitted: true },
    ] }))).toBe(true);
    expect(everyoneSubmitted(diagram({ coders: [
      { userId: 1, coded: 31, submitted: true }, { userId: 2, coded: 30, submitted: false },
    ] }))).toBe(false);
  });

  it('a diagram with no coders is not "everyone submitted"', () => {
    expect(everyoneSubmitted(diagram({ coders: [] }))).toBe(false);
  });

  it('names the coders who have not submitted', () => {
    const d = diagram({ coders: [
      { userId: 1, coded: 31, submitted: false }, { userId: 2, coded: 0, submitted: false },
    ] });
    expect(unsubmittedNames(d, r)).toEqual(['Ana', 'Ben']);
  });
});

describe('startReviewMessage', () => {
  it('everyone submitted', () => {
    expect(startReviewMessage('Episode 4', [])).toBe("Start review for Episode 4? Everyone's codes freeze.");
  });

  it('someone has not submitted', () => {
    expect(startReviewMessage('Episode 4', ['Ana', 'Ben'])).toBe(
      'Not everyone has submitted (Ana, Ben). Start review anyway? Their current codes will count and freeze.',
    );
  });
});

describe('backToCodingMessage', () => {
  it('names the diagram and what is kept and cleared', () => {
    expect(backToCodingMessage('Episode 4')).toBe(
      "Send Episode 4 back to coding? Everyone's codes stay and can be changed again. "
        + 'Submissions and consensus picks are cleared; discussion notes stay on the diagram.',
    );
  });
});

describe('uncodedSubmitMessage', () => {
  it('plural', () => {
    expect(uncodedSubmitMessage(3)).toBe('3 responsive moves are still uncoded. Submit anyway?');
  });

  it('singular', () => {
    expect(uncodedSubmitMessage(1)).toBe('1 responsive move is still uncoded. Submit anyway?');
  });
});

describe('finalizeMessage', () => {
  const base = 'Finalize Episode 4? Consensus codes are written into the diagram as one version '
    + '("Consensus: Week 1") and the diagram unlocks.';

  it('every coded move has a consensus code', () => {
    expect(finalizeMessage('Episode 4', 'Week 1', 0)).toBe(base);
  });

  it('names how many coded moves will be left uncoded', () => {
    expect(finalizeMessage('Episode 4', 'Week 1', 3)).toBe(
      `${base}\n\n3 responsive moves have no consensus code and will be left uncoded (Action).`,
    );
  });

  it('singular', () => {
    expect(finalizeMessage('Episode 4', 'Week 1', 1)).toBe(
      `${base}\n\n1 responsive move has no consensus code and will be left uncoded (Action).`,
    );
  });
});

describe('reopenMessage', () => {
  it('says the diagram locks again', () => {
    expect(reopenMessage('Episode 4')).toBe('Reopen review for Episode 4? The diagram locks again until you finalize.');
  });
});

describe('badgeText', () => {
  it('shows the count up to 9, then 9+', () => {
    expect(badgeText(1)).toBe('1');
    expect(badgeText(9)).toBe('9');
    expect(badgeText(10)).toBe('9+');
  });
});

describe('membersNotInRound', () => {
  it('lists members who are not active coders; removed coders can be added back', () => {
    const members = [
      { id: 1, email: 'a@example.invalid', displayName: 'Ana', role: 'member' as const },
      { id: 3, email: 'c@example.invalid', displayName: 'Cy', role: 'member' as const },
      { id: 4, email: 'd@example.invalid', displayName: 'Dee', role: 'admin' as const },
    ];
    expect(membersNotInRound(members, round()).map((m) => m.id)).toEqual([3, 4]);
  });
});

describe('practice labels', () => {
  it('finalize names the practice label for a practice round', () => {
    expect(finalizeMessage('Ep 4', 'Week 1', 0, true)).toContain('("Practice consensus: Week 1")');
    expect(finalizeMessage('Ep 4', 'Week 1', 0)).toContain('("Consensus: Week 1")');
  });

  it('the practice coding banner text', () => {
    expect(practiceCodingText('Week 1')).toBe('Practice round "Week 1": everyone\'s codes are visible to the group.');
  });
});

describe('delete round', () => {
  it('can delete a round with no diagrams, or only removed ones', () => {
    expect(canDeleteRound(round({ diagrams: [] }))).toBe(true);
    expect(canDeleteRound(round({ diagrams: [diagram({ state: 'removed' }), diagram({ diagramId: 2, state: 'removed' })] }))).toBe(true);
  });

  it('cannot delete a round with a diagram in coding, review, or finalized', () => {
    for (const state of ['coding', 'review', 'finalized'] as const) {
      expect(canDeleteRound(round({ diagrams: [diagram({ state: 'removed' }), diagram({ diagramId: 2, state })] }))).toBe(false);
    }
  });

  it('the confirmation names the round', () => {
    expect(deleteRoundMessage('test round hi guys')).toBe(
      'Delete test round hi guys? It has no diagrams left, so it disappears from the Rounds list. '
      + 'Its record (including any codes from removed diagrams) stays on the server.',
    );
  });
});

describe('master change marks', () => {
  it('tags and aspects', () => {
    expect([changeTag('new'), changeTag('changed'), changeTag('removed')]).toEqual(['New', 'Changed', 'Removed']);
    expect((['text', 'speaker', 'time', 'kind', 'attached'] as const).map(aspectLabel))
      .toEqual(['Text', 'Speaker', 'Time', 'Kind', 'Attached to']);
  });

  it('counts', () => {
    expect(changesButtonText(1)).toBe('1 change from the master');
    expect(changesButtonText(3)).toBe('3 changes from the master');
    expect(uncheckedLabel(1)).toBe('1 change not checked');
    expect(uncheckedLabel(2)).toBe('2 changes not checked');
  });

  it('names coders with unchecked changes, and Start review says so', () => {
    const round = {
      id: 1, name: 'R', createdAt: '', createdBy: '', practice: false,
      coders: [{ userId: 1, displayName: 'Ana', removed: false }, { userId: 2, displayName: 'Ben', removed: false }],
      diagrams: [],
    };
    const d = {
      diagramId: 5, title: 'One', state: 'coding' as const, unlockedBy: null, totalMoves: 3,
      coders: [
        { userId: 1, coded: 3, submitted: true, uncheckedChanges: 2 },
        { userId: 2, coded: 3, submitted: true, uncheckedChanges: 0 },
      ],
    };
    expect(uncheckedNames(d, round)).toEqual(['Ana']);
    expect(startReviewMessage('One', [], ['Ana'])).toBe(
      "Start review for One? Everyone's codes freeze.\n\nNot everyone has checked the master's changes (Ana).",
    );
    expect(startReviewMessage('One', ['Ben'], [])).toBe(startReviewMessage('One', ['Ben']));
  });
});
