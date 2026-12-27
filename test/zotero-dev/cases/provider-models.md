[Case index](../case-index.md) · [Script kit](../scripts/provider-models/README.md)

# Provider Model menus

### 1. Open the upgraded pane

Upgrade the disposable #411 installation in place. Use baseline 0 and
cleanup. No fixture, personal key or speech is needed. In the real
pane, inspect the three XUL Model menus. With no configured key, MiMo
asks for a key. OpenRouter shows All models and loads eligible choices
from the public catalog. Inspect the option values and localized labels.
The first priced entries should be free. Fish Audio should show a
parenthesized cost after its Model IDs.

### 2. Select while enabled

Use a disposable enabled-pref transition for OpenRouter. Select an
offered free Model using the actual menu command. Confirm the preference
equals the exact list ID, the Model menu is usable and the key field is
locked. Select All models again and verify the empty filter. Exercise a
Fish Model pick while its switch is on. Restore the changed preferences,
including user-value flags. The local tests cover the request methods,
MiMo filtering, stale results, failed discovery and catalog restrictions.

### 3. Match dropdowns to the input column

In an empty-key profile, compare each Model menu with its Provider's
API key field and with MiMo's Voices field. Measure the left and right
edges, width and height. Check the rendered edges as well as the
element boxes on macOS. Compare the public OpenRouter list after
loading and the disabled MiMo menu while its hint is visible. A
wrapping hint or a retry control must leave those field dimensions
unchanged. Restore the settings window after measuring.

### 4. OpenRouter Fish voice sources and labels

On a disposable profile without keys, select a Fish Audio Model in
OpenRouter. The two Fish rows follow Model. Expect just **Official voices**
(on) and **Manual voices** (off). Turning on Manual voices enables the ID
field. Paste a public voice link, select All models, then a non-Fish Model,
then return to a Fish Model. Check that the rows hide and the saved
switches and link return. The standalone Fish Audio Provider still has
three switches.

With a dummy OpenRouter key and an enabled-pref transition, check the
Settings voice browser. The specific Model shows speaker names alone,
without **Default voice**. Turning off both sources leaves no voices.
All models includes Model names and the Fish default. Snapshot and
restore all touched prefs and their user-value flags. No speech or
personal credentials are needed.

The pre-#532 `fish-rows.js` probe reads the removed checkbox and the old
`fish-browser.js` expectation includes the default in both views. Use
the expectations above. Local tests in `test/core/providers/openrouter-fish.test.ts`
and `test/ui/prefs-pane-state.test.ts` cover the source combinations,
saved personal settings, request routing and preview cancellation.

### 5. Uniform Model ordering and labeled voices

Upgrade from beta4 with no keys or readers. In Settings, check that Fish
Audio's Model menu begins with All models, followed by free Models and
the remaining Models, each group alphabetical. Select All models with
a native command and read back the preference. Verify the existing
specific selection can be restored. Confirm the OpenAI Compatible input
offers All models and can still accept a custom ID. With the MiMo key
absent, verify the existing key hint and disabled menu. Local fixtures
cover authenticated MiMo discovery, per-Model routing, and restoration
of an aggregate selection without an account or a billable request.
