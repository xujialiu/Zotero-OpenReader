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
