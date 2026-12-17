# IDRL Language Reference (1.0 vs. 1.1)

## 1. Grammar & Compiler Bounds
- ANTLR4 Grammar: [Idrl.g4](../src/main/antlr4/Idrl.g4) (verbatim Appendix A; case-insensitive keywords, case-sensitive string literals and hazard keys).
- Compiler (`IdrlCompiler.java`):
  - Max 64 KiB UTF-8 source; NUL characters rejected; CRLF/CR normalized to LF before hashing.
  - Max 8,192 non-EOF tokens; pre-parse guard caps parenthesis depth at 32, consecutive `NOT` runs at 32, and combined `(` + `NOT` tokens per rule at 64 (underflow rejected).
  - Bounded `BaseErrorListener` on both lexer and parser retaining up to 20 diagnostics; any lexical, syntax, or semantic error discards the entire policy without partial activation.
  - 1..128 rules; unique rule names (case-insensitive uniqueness, original casing preserved, <= 64 chars); priority `0..1000`; count operand `0..1,000,000`; `1..16` effects per rule; max one `ACTION` and one `URGENCY` per rule; notes `1..256` nonblank Unicode code points without control characters.

## 2. Evaluation Semantics & Execution Gate
- Rules sort by descending `priority`, breaking ties by ascending `sourceIndex`.
- All matching rules execute; `NOT > AND > OR`; `affected == null` evaluates all six relational operators (`==`, `!=`, `>=`, `<=`, `>`, `<`) to `false`.
- First matching `ACTION` and first matching `URGENCY` win independently (defaulting independently to `clarify` and `unknown` without injecting synthetic rule names). Capabilities deduplicate in encounter order; notes preserve encounter order.
- `ExecutionGate.check` independently blocks holds unless `action == suggest_dispatch`, `resources` is nonempty, `pin` is valid & confirmed, and `facts` are current; rejects the whole allocation with `POLICY_CONFLICT` if `fire` is requested without evidenced `hazards.fire == reported` or if resources accompany a review/clarify action.

## 3. IDRL 1.0 (`assignment2.idrl`) vs. IDRL 1.1 (`default.idrl`) Diff

| Rule | IDRL 1.0 (`assignment2.idrl`) | IDRL 1.1 (`default.idrl`) | Rationale |
|---|---|---|---|
| `mass_casualty_triage` (100) | Note mentions `"dual ambulance + rescue staging"` | Note clarifies `"request one ambulance and one rescue capability"` | Avoids misleading quantity claim; deduplicated capability list requests 1 unit per capability. |
| `fire_denied_safety_guard` (65) | `TAG "fire" AND HAZARD fire IS "denied"` | `FLAG "fire_tag_suppressed" AND HAZARD fire IS "denied"` | Normalization removes `"fire"` tag on denial, so 1.0 rule 65 could not fire; 1.1 audits the preserved suppression flag. |
| `unlocated_emergency_clarify` (60) | Checks `crash \| medical \| fire` tags only | Also checks `HAZARD injury IS "reported" OR HAZARD trapped IS "reported"` | Ensures standalone reported entrapment/injury without place text emits missing-landmark note. |
| `explicit_referral` (40) | Excludes `crash \| medical \| fire` tags only | Excludes `crash \| medical` tags and reported `injury \| fire \| trapped` hazards | Prevents referral action when an evidenced hazard is reported (Case 9). |
| `explicit_non_emergency` (35) | Excludes `crash \| medical \| fire` tags only | Also excludes reported hazards and `FLAG "explicit_referral"` | Referral takes precedence over non-emergency when both flags exist. |

*(Note: As recorded in ADR-08 of [decisions.md](decisions.md), `default.idrl` Rule 10 `insufficient_detail` retains `TAG "fire"` verbatim from Appendix C.)*

## 4. Invalid Policy Examples (Rejected Whole)
- Missing `THEN`: `RULE r1 PRIORITY 10: WHEN TAG "crash" NOTE "oops"` -> `parser SYNTAX_ERROR`
- Case-insensitive duplicate rule: `RULE Dup PRIORITY 10: ...` + `RULE dup PRIORITY 20: ...` -> `semantic DUPLICATE_RULE_NAME`
- Priority out of range: `RULE r1 PRIORITY 1001: ...` -> `semantic PRIORITY_OUT_OF_RANGE`
- Bad literal on unreachable branch: `WHEN (TAG "crash" AND NOT TAG "crash") AND TAG "CRASH"` -> `semantic UNKNOWN_TAG`
