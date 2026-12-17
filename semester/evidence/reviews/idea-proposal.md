# SE314 Idea & Brainstorming Record

- **Selected Domain:** Smart Health & Telemedicine (Emergency Triage Routing Simulation — Educational Only)
- **Original Team Proposal (ClassroomTwin):** See [alternatives-considered.md](alternatives-considered.md)
- **Exploratory Brainstorming Notes:** `concepts_brief.md` (dated `2026-11-22` for `@crankysmh47`)
- **Final Selected Project:** **Imdad (SE314 IDRL Closed-Loop Emergency Dispatch Simulation)**, extending the existing baseline repository at `https://github.com/crankysmh47/imdad` (pinned commit `6cc848c913cef36017c2db85f04410fd93ba9022`).

## Rationale for Selecting & Extending Imdad

1. **Continuity with Existing Codebase & Assignment 2 (IDRL):**
   - The team already had a working bilingual (Urdu + English) emergency intake prototype (`github.com/crankysmh47/imdad`) and had defined the **Imdad Dispatch Rule Language (IDRL)** in SE314 Assignment 2 (`SE314_Assignment_2_Imdad.docx`).
   - Rather than starting from scratch on ClassroomTwin, extending Imdad allowed the team to focus on Software Construction rigor: replacing the proposed Python parser with an ANTLR4-backed Java AST evaluator, building a closed-loop multi-agent simulation with formal ADTs (`checkRep()`), single-writer concurrency, recursive zone routing, and deterministic journal replay.

2. **Prior Proposal (ClassroomTwin) Retained for Record:**
   - ClassroomTwin was an AI-agent system where a teacher uploads a lesson plan and runs it against simulated AI student profiles (fast learner, distracted, anxious, questioning) to identify weak points and missing prior knowledge.
   - It was superseded in favor of Imdad because Imdad provided a concrete DSL (IDRL), an existing Urdu deterministic extractor, and clearer non-LLM formal invariants (exclusivity, hold expiry, pin confirmation gates, and thread-safe state transitions).

> **Note on LMS Receipt:** If an external LMS submission receipt (`lms-submission-receipt.png` or `.pdf`) was issued for the original ClassroomTwin or Imdad topic submission, attach it alongside this file in `semester/evidence/reviews/`.
