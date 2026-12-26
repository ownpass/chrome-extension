# Changelog

All notable changes to the OwnPass Chrome extension are listed here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- A long field, such as an SSH key, no longer has large empty spaces around it.

### Security

- Releases carry a signed build attestation, so you can check that a download was built from this code.

## [0.2.0] - 2026-12-23

### Added

- Delete an item, or remove one somebody shares with you, from its screen.
- The websites you chose "Never for this site" for have their own screen under Settings, where you can search and
  remove them.

### Changed

- A site without a login says so in one line, with "Use an existing one" beside it.
- A long screen scrolls between the title and the tabs, which stay in place.
- Forms have less space between their fields. The box for a new login no longer repeats the site and username above them.
- The generator takes less space, and shows the password in a box of its own.
- Icon buttons are square with rounded corners, like the other controls.

### Fixed

- A long name or username no longer makes the list of items wider than the popup.
- The login and unlock screens are white down to the bottom of the popup.
- The box on a page is never taller than the page. It scrolls, so all its buttons can be reached.
- A failed login or unlock shows its message as wide as the form, with room above the button.
- The eye of a hidden field is as large as the copy icon and on the same line.
- The buttons of an item in the list are inside its box.
- The separate OwnPass window keeps its content in the middle, whatever its size.
- Unlocking from the box on a page closes that separate window, and the box goes on to offer to save the login.

## [0.1.0] - 2026-12-23

### Added

- Website icons for logins.

### Changed

- A login starts with the website, then the username and the password, and has no one-time code field.
- A new Manifest V3 extension replaces the old one.

### Fixed

- Showing a hidden field in the popup.

[Unreleased]: https://github.com/ownpass/chrome-extension/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/ownpass/chrome-extension/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/ownpass/chrome-extension/releases/tag/v0.1.0
