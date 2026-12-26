# LWrite editor comparisons

The left column shows the production build of `6e79377`. The right shows this branch with the same synthetic documents, viewport sizes and input sequences. Chromium used reduced motion for the captures.

## Search and insertion at 320 × 568

The German search uses a 20 px root font and a simulated 280 px keyboard inset. The dock marks the bottom of the usable viewport. Chromium still draws the part of the page a physical keyboard would cover. In the first pair, the second match moves above the dock. In the second, the table grid, caption and number fields agree after choosing four rows and two columns with the arrow keys.

| Before | After |
| --- | --- |
| ![Second match obscured by the toolbar](before-320-marker.png) | ![Second match visible above the toolbar](after-320-marker.png) |
| ![Four by two grid with three by three in the fields](before-320-table-keys.png) | ![Four by two grid and matching fields](after-320-table-keys.png) |

## Library and history at 390 × 844

Close the library after an unsuccessful search, then reopen it. The saved document is visible immediately. In version history, saving selects the new version and reports success in the header, leaving the preview clear.

| Before | After |
| --- | --- |
| ![Old query still filtering the reopened library](before-390-reopen.png) | ![Reopened library shows the saved document](after-390-reopen.png) |
| ![Automatic version still selected after saving](before-390-history.png) | ![New manual version selected with inline feedback](after-390-history.png) |

## Smart Graphics at 768 × 800

Insert a Block List. Its contextual tools now start after Undo and Redo, within reach before scrolling the toolbar.

| Before | After |
| --- | --- |
| ![Most graphic controls offscreen](before-768-graphic.png) | ![Graphic controls together at the start of the toolbar](after-768-graphic.png) |

## Editing at 1024 × 768 and 1440 × 900

The same selection shows the revised neutral surfaces, title weight and field spacing. The document typography and line breaks stay the same.

| Before | After |
| --- | --- |
| ![Dark editor before](before-1024-edit.png) | ![Dark editor after](after-1024-edit.png) |
| ![Light editor before](before-1440-edit.png) | ![Light editor after](after-1440-edit.png) |
