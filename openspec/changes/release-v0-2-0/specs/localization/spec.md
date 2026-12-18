## ADDED Requirements

### Requirement: English and Ukrainian user text

The command line, its help, errors, warnings and statuses SHALL be available in English and Ukrainian. The language SHALL be chosen by `AI_LANG`, then the user override `language`, then the locale variables, then English. Machine-readable output, identifiers, ENV names, file names and runtime logs SHALL NOT be translated.

#### Scenario: Ukrainian output

- **WHEN** `AI_LANG=uk` is set and the user runs `ai-agent config list`
- **THEN** headers and messages are in Ukrainian and `--json` output has the same field names as in English

#### Scenario: Missing translation

- **WHEN** a Ukrainian text is missing
- **THEN** the English text is used instead of a blank or a key

### Requirement: Synchronized catalogs and documentation

The two language catalogs SHALL have identical keys and placeholders, and every English document SHALL have a Ukrainian counterpart. Both README files SHALL start with a language switch.

#### Scenario: Catalog parity test

- **WHEN** a key exists in one language only
- **THEN** the unit tests fail
