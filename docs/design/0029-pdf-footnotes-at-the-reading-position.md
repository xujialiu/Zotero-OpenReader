# Check PDF footnotes where listening begins

*See the [engineering decision](../adr/0029-pdf-footnotes-at-the-reading-position.md).*

A listener reopening a book on page 200 wants to hear page 200. With
either PDF footnote switch on, check the page containing the first
sentence. If the sentence continues onto the next page, check both.
While it plays, check the rest of the document in the background, giving
the upcoming pages priority. Jumping to page 350 puts that page first.

Sometimes a listener starts directly at an endnote. The only clue that
identifies it might be a link on page 12. If that clue has yet to turn
up, read the passage. If it turns up halfway through a sentence, finish
the sentence. Going back to that passage uses what the reader now knows
and honors the listener's footnote settings.

Checking the whole book first could catch the endnote on the first
visit. It would also make someone listening on page 200 wait for
unrelated pages. The occasional spoken note is the cost of starting
sooner. The [footnote identification rules](0028-pdf-footnote-evidence.md)
apply on every visit.
