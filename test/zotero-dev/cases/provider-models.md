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

On a disposable profile without keys, select a Fish Audio Model. Check
that the two Fish rows follow Model, Official voices is on, Your voices
is disabled and Manual voices enables the ID field. Enter a known public
Fish voice link, select All models, then a different Provider's Model,
then return to a Fish Model. Check that the two rows hide and the saved
switches and ID return. An enabled-pref transition with a dummy key can
exercise the public voice listing and editing while enabled. In the
Settings voice browser, confirm that the concrete Model shows only the
speaker name and that All models includes the Model name. No speech or
personal credentials are needed. Snapshot and restore all touched prefs
and their user-value flags.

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
