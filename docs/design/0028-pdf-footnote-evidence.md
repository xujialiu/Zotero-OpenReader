# A PDF can identify a footnote marker even when its link is broken

*See the [engineering decision](../adr/0028-pdf-footnote-evidence.md).*

Suppose a sentence reads “The method is faster⁴ on long passages.”
The PDF identifies the raised four as a footnote link. Clicking it goes
nowhere. With “Skip PDF footnote markers (beta)” on, the listener hears
“The method is faster on long passages.” A nearby exponent or an ordinary
four still belongs to the sentence.

At the foot of the page, a line begins “4. We tested English text only.”
With “Skip PDF footnotes (beta)” on, the listener skips that passage
when the PDF identifies the note and its full extent can be determined.
If the broken link, a matching number and small print are all that the
file supplies, the listener hears the passage. This also applies when
both switches are on.

Guessing from the layout would skip more notes in older papers. It could
also silence a numbered instruction or part of an equation. The first
PDF beta accepts the occasional spoken note to keep that material audible.
