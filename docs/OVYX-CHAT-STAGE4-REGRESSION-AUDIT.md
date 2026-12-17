# OVYX Chat Experience 2.0 — Stage 4 Regression Audit

Audit baseline: `main` at `712f0919a113e5fb8467cbea5296942cc64852f8`.

This stage is a verification project. It must not redesign the chat UI or replace working Firebase, Cloudflare Workers AI, project editing, preview, or Web Studio paths.

## Existing coverage confirmed

| Area | Existing evidence | Audit result |
|---|---|---|
| Desktop/mobile layouts | Assistant Workspace and Pulse Composer browser suites run at desktop and 390px mobile viewports | Covered in emulated Chromium |
| Four composer modes | Pulse Composer browser suite selects Build, Plan, Ask, and Fix and checks the live mode and placeholder | Mode selection covered; full successful end-to-end execution of every mode is not established |
| Voice notes | Pulse Composer browser suite exercises recording, transcription, transcript handoff and cancellation | Covered with browser fixtures |
| AI cancellation | Pulse Composer browser suite verifies AbortSignal cancellation and restoration of Send state | Covered |
| Attachments | Pulse Composer browser suite tests document/image staging, previews, removal, clear draft and attachment preservation | Covered with fixtures |
| Image generation | Pulse Composer browser suite intercepts the image endpoint, checks rendered output and Use in website attachment handoff | UI contract covered; does not spend live AI quota |
| Project inspection and edits | Assistant Workspace browser suite exercises search/read/prepare/apply tool loop and explicit approval | Covered with isolated API fixtures |
| Activity, completion and errors | Response presentation runtime has static contract coverage; new browser regression exercises its rendered lifecycle and restores a failed user prompt through Edit Prompt | Browser coverage added in this stage |
| Safe response formatting | Response presentation and Assistant Workspace contracts cover escaped model HTML and formatted output | Covered by existing contract/browser checks |

## Important limits found

### Streaming is not implemented in the current Web Studio AI request path

The current `secureGenerate` implementation sends `Accept: application/json` and consumes the response with `r.json()`. `WebStudio.callAI` awaits the complete `OVYXAIService.generate()` result before applying the result to the project. The current response presentation activity indicator therefore represents request lifecycle stages, not token-by-token streamed response text.

The existing source comment about preserving scroll position while an answer is streaming is not proof that the current AI response transport streams tokens.

Stage 4 must not claim streaming is verified. Implementing true streaming would be a separate product/runtime change requiring explicit design for Cloudflare Workers AI response transport, cancellation, partial output, retries and error recovery. This audit does not introduce that feature.

### Android device verification

The browser suites exercise desktop and mobile Chromium viewports. The Assistant Workspace suite also simulates a reduced visual viewport to test keyboard layout behaviour. These checks do not equal a physical Android Chrome/device test. Record physical-device verification separately when a device is available.

### End-to-end mode coverage

The Pulse Composer browser suite verifies that all four mode controls update the real Web Studio mode and mode-specific prompt guidance. It also exercises Ask-mode cancellation and other shared composer flows. It does not establish a successful real-provider build, plan, ask and fix transaction for every mode; live-provider tests must remain explicitly budgeted and use Cloudflare Workers AI only.

## Changes in this audit

- Add a desktop/mobile browser regression for the actual Web Studio response-presentation lifecycle: generating activity, applying/checking stages, verified completion, explicit error cards, failed-prompt recovery through Edit Prompt and safe formatted output.
- Wire the new browser regression into the Web Studio quality workflow.
- Keep all test AI calls stubbed at the service boundary. No live AI quota is consumed and no production AI, Firebase or project-write implementation is changed.

## Verification follow-up

- Re-run the failed Owner Controls job on the audit baseline. Both attempts failed because the Templates browser test reached three catalogue cards but Playwright still considered the feed hidden; the failure needs visibility diagnostics before any production change is considered.
- Run the new response-presentation browser regression on desktop and mobile.
- Run the full required PR checks on the final audit commit. Merge only after all required checks pass on that exact SHA.
