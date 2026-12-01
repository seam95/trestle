# Project candidates in Add project

## Ownership

Project import turns the project records the Pialo host already knows into
repositories worth offering in the Add project dialog. Adding them is the
dialog's ordinary batch add. The filter is pure: the dialog owns discovery,
availability checks and selection.

## Invariants

- Only git repositories are offered. Configured projects, filesystem roots,
  managed chats, duplicates, anything under a hidden, temporary or system folder
  and folders whose availability cannot be confirmed are left out.
- Candidates arrive newest first by the host's update time, and a host-provided
  name wins over the folder name.
- The same folder listed under different path spellings appears once.
- Nothing is added without the person selecting it, and the entry shows only
  while there is something to offer.

## Decisions

### Why a filtered list and not everything the host knows

The host's project records include every folder a client ever started in: one
machine carried 804 records, of which 45 still existed, including home, Pialo's
own config, editor storage and archived isolated spaces. The host list says where
the app ran, not what the person works on. Requiring a repository outside machine
folders leaves the real projects.

### Why a place in the dialog and not a one-time import

Adding everything in one click put that whole list in the sidebar, and a banner
inside the folder list pushed the folders down until dismissed for good. A
selectable list costs nothing while unused, so it needs no dismissal, no
completion flag and no special saving path.
