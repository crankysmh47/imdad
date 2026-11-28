# Elevation audit

## Baseline

Captured Home, Civilian, Tracking, Staff sign-in, Dispatcher queue, Incident workstation and Crew at 1440, 1024, 768 and 390 px. No horizontal overflow was detected.

| Screen | Findings |
| --- | --- |
| Home | Desktop space under the map went unused. Entry rows repeated the same action in their link and caption. The training scenario was hard to find. |
| Civilian | Incident radio controls and the textarea resize handle looked browser-default. The desk choice needed a hint. The pin and map cue followed the submit action on narrow screens. |
| Tracking | The long opaque ID competed with the status. Voice and preview panels displaced the route on mobile. The route lacked a clear share action. |
| Staff | Fixture help took an entire panel. The workspace lacked signed-in identity. |
| Queue | The report table left most of the viewport empty and had no priority, age, or map context. |
| Incident | The large title and voice strip took space from approval. The case list disappeared on selection. Rules and receipts looked like raw implementation metadata. |
| Crew | The receipt wrapped across several lines and visually outweighed the next crew action. |

## Changes in response

The guided demo sits on the main routes. Incident types use original pictogram tiles. The scene suggests a demo desk and keeps manual selection available. Tracking puts the ticket, current status and map before secondary tools. Rescue uses a dark workspace with a queue, resizable map and details, and signed-in identity. Crew receipts sit behind a disclosure. Case references, elapsed age, voice state and confirmation actions use consistent tabular labels.

## Release verification

The mock matrix covered Home, Civilian, Tracking, Staff, Queue, Workstation, Crew, Demo, Privacy, Terms and Credits across 360, 390, 768, 1024, 1440 and 2560 px in both language and theme settings. All 264 observations fit their viewport. The automated matrix recorded no browser errors or cross-origin network requests. Tested axe WCAG A/AA combinations recorded no violations.

Lighthouse mobile navigation audits, performance / accessibility.

| View | Performance | Accessibility |
| --- | ---: | ---: |
| Civilian | 95 | 100 |
| Tracking | 96 | 100 |
| Dispatcher | 99 | 100 |
| Crew | 98 | 100 |

The initial audit found layout shifts from the mobile voice surface and loading panels. The release reserves their main dimensions, uses the low-data atlas on phones, and avoids showing the response map before case data is ready. Marker decluttering also keeps assigned units and candidate targets from overlapping at the audited zoom.
