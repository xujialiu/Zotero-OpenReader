# Choosing a Model and voice together

*See the [engineering decision](../adr/0036-all-models.md).*

Model lists begin with **All models**. Confirmed free Models follow,
alphabetically by displayed name. Paid Models and Models with unknown
pricing share the next alphabetical group. Only known prices receive a
localized free or paid suffix. An unpriced Model displays its name alone.

Choose All models to see each available speaker with its Model, for
example **s3-pro-free · Sarah**. Choosing that row tells OpenReader which
Model to use for that document. A specific Model gives a shorter list
with speaker names alone. Each Provider keeps its existing initial Model.

Fish Audio, Xiaomi MiMo and OpenAI Compatible previously remembered a
speaker separately from the Model in Settings. Switching between a
specific Model and All models can require choosing the voice again.
A blank OpenAI Compatible Model field selects All models.
OpenAI Compatible still accepts a typed Model name for servers that
cannot identify their speech Models. Azure Speech exposes a voice
directory, so its readers choose a voice directly.
