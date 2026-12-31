# Starting partway through a long book

*See the [engineering decision](../adr/0038-preparing-long-books.md).*

You press Play halfway through a book and realize you chose the wrong
passage. Preparing the whole book in one go can leave the Zotero window
unable to respond even to Stop.

Zotero still works out the reading order and where a paragraph continues
across pages. OpenReader asks Zotero to divide the text into sentences
a few paragraphs at a time. Between batches, Zotero can handle Stop or
a change of starting point.

OpenReader gives priority to locating your starting sentence and its
paragraph on the page. Most other sentences can wait until you reach
them. Deferring only this step would still leave the window waiting
for Zotero to divide the entire book into sentences.

Reading still waits for the full sentence list so you can Skip or Jump
across the book. Working in batches can take longer overall, and one
complex paragraph can still hold up the window. The Player may show
**Estimating…** while it counts the remaining text and learns the
voice's pace from audio prepared for Reading.

Reopening the Player in the same tab can reuse the list while checking
where to start again. Keeping it costs memory. Closing the tab or
changing which passages to skip can mean preparing the book again.
Short documents and readers that cannot use batches keep Zotero's
usual preparation, which can still block the window.
