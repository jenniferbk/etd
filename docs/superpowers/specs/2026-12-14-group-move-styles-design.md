# Responsive-move look for every diagram — short design

Requested 2026-12-14 (Anna Conner, via Jennifer).

## Why

Element styles (⋯ → Element styles) are saved inside each diagram, so the group's diagrams look different and a new diagram starts from built-in defaults. Anna wants every question and responsive move drawn the same way on every diagram, for everyone. Jennifer wants uncoded responsive moves (Action) to keep a slightly different background so they stand out.

## The look (Jennifer, 2026-12-14)

| Type | Border | Shape | Background |
|------|--------|-------|------------|
| Action (uncoded) | dashed | ellipse | cream `#FFF8DC` (builder's call for "yellow cream") |
| Question | dashed | ellipse | white `#FFFFFF` |
| Other | dashed | ellipse | white `#FFFFFF` |

Border color stays as it is: teacher moves red, student moves blue (Jennifer chose this so teacher and student moves still differ once every border is dashed). No border color setting is added. Argument elements (Data, Claim, …) don't change.

## Approaches

- **New defaults + "Apply to every diagram" button (chosen by Jennifer).** New diagrams start with the look; a button in Element styles copies the open diagram's type styles to every diagram in the group. Reusable later.
- Group-wide style setting mirrored into each diagram on open (like the codebook): always consistent, but changes how Element styles works. Bigger.
- New defaults + a one-time script on the lab Mac: needs hands on the Mac, leaves nothing reusable.

## Design

- **Defaults:** `createCurrentDefaults()` in `src/utils/styleConfigDefaults.ts` uses the table above for the three support types. The frozen v1.2 migration defaults don't change. Existing diagrams keep their saved styles until the button is used.
- **Button:** Element styles gets **Apply to every diagram in the group…**, shown when the open diagram is a library diagram and the user is signed in. It asks first: "Apply these element styles to all N diagrams in <group>? Each diagram gets a History version labeled 'Element styles applied'. Kind styles and the codebook are not changed." It applies the styles in the dialog (saved first if they were edited).
- **Server:** `POST /api/groups/:gid/element-styles` with `{ argumentTypes, supportTypes }` (zod-validated against the `TypeStyle` shape). Any group member may call it. For every diagram in the group that isn't in the trash, it reads the current `styleConfig`, replaces `argumentTypes` and `supportTypes`, keeps `subtypes` and `categories` (kind styles and the codebook mirror), and saves through `live.applyAndSave` as a `set styleConfig` op labeled "Element styles applied". A diagram whose styles already match is skipped. The response is `{ updated, skipped }`. The round lock already allows `set` ops, so locked diagrams update too; coding copies pick it up when reopened.
- **Kind styles:** a kind's own shape or background override (e.g. Displays as a white ellipse) still wins over its type. None of the current overrides conflicts with this look.

## Left to the builder

Button placement in the Settings modal, the success toast ("Updated N diagrams"), and tests following the existing route tests.
