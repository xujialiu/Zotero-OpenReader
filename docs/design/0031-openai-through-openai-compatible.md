# Use OpenAI through OpenAI Compatible

*The engineering half is [ADR 0031](../adr/0031-openai-through-openai-compatible.md).*

OpenAI Compatible becomes the one place to set up OpenAI's speech
service or a compatible server of your choice. The separate OpenAI
choice goes away in Settings, the voice browser and the Player.
Xiaomi MiMo keeps its own controls.

Why leave out a conversational replacement? It can answer a question
in a novel or add an explanation of its own. What you hear then differs
from the highlighted passage. We
[choose services for faithful reading](../PHILOSOPHY.md#rules),
so we are keeping the existing way of asking for speech.

## Which setup you keep

The update keeps the first setup that applies, in this order.

1. OpenAI Compatible is on.
2. OpenAI is on.
3. OpenAI Compatible is set up but off.
4. OpenAI is set up but off.

An active service takes priority so that a server you tried and turned
off cannot displace the one you use. If both are on or both are off,
the existing OpenAI Compatible setup takes priority when both qualify.
For a service that is off, OpenAI Compatible needs an Address to count
as set up. OpenAI needs an API key. The Model shown on a fresh install
does not count.

If you keep OpenAI Compatible, its settings stay as you left them. If
you keep OpenAI, its address, key, Model and Voices move together. Any
Extra headers from the previous server are removed so its credentials
cannot go to OpenAI. A setup that was off stays off.

The update keeps your Model. If the service stops offering it, you will
need to choose another one yourself.

Only if you lose a configured setup will you see a one-time notice. It
names the service you kept and explains that some documents may need a
new voice. You can keep working without dismissing it.

## What happens to your voices

Your Global default voice, each Document voice and your favorites follow
the setup you keep. If OpenAI wins, you will find its voices under
OpenAI Compatible. The update itself requests no speech. When the
service and voice stay the same, you can keep reading without another
confirmation.

Suppose you used OpenAI's `alloy` for a novel and your own server's
`alloy` for a paper. With both services on, your server stays. The
paper keeps its voice. The novel still remembers the old choice as
unavailable and waits for you to choose a voice. The same rule protects
the paper if OpenAI wins instead. A favorite on one server never marks
a voice on the other just because their names match.

This also applies when you change servers later. You will need to pick
a voice again for any document that used the previous server. Changing
only the Model or replacing a key on the same server leaves your choices
intact.

## Your settings and keys

To change servers after your OpenAI key moves, first clear that key.
This extra step keeps the key from going to the next server by mistake.

If the update stops partway through, it can resume. Once the transfer
succeeds, the plugin removes the old settings and discarded credentials
from this computer. It keeps no extra copy of either key for recovery.

## Backups and other computers

Restoring a settings backup that contains the two Providers follows the
same order as updating. Settings sync through the WebDAV folder keeps
each server address with its own credentials. A server on this computer
or its local network still stays on this computer.

If you update one computer first, the two versions temporarily stop
sharing the affected Provider settings, voice choices and favorites.
Otherwise a choice made on one computer could send a document to a
different service on the other. Other settings and reading positions
continue to sync. Once both computers are updated, the affected settings
can sync again.

Restoring a backup and receiving settings from another computer still
check the services they enable. Checking OpenAI Compatible can cost you
the price of reading “Hi”. The update adds no check of its own.

## What a reader gives up

OpenAI Compatible holds one server at a time. Keeping the separate
OpenAI choice would let readers keep both servers ready, at the cost of
maintaining a second set of controls for the same way of reading text.
With one setup, a reader who used both may have to reenter settings to
switch servers. As with
[any unavailable voice](0009-each-document-keeps-its-voice.md), the
reader decides what can take its place.
