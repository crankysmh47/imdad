# Alternatives Considered (SE314 Brainstorming)

## 1. ClassroomTwin (Initial Proposal — Not Selected for Final Implementation)
ClassroomTwin is an AI-agent system that lets teachers test a lesson before delivering it. The teacher uploads a lesson plan, and the system runs it against a simulated class of AI student agents, each with a distinct profile such as a fast learner, a distracted student, an anxious student, or a student who questions everything. The agents react to each part of the lesson, ask questions, and show where they get confused or lose interest. The system then generates a report that highlights weak points in the lesson (for example, concepts that assume missing prior knowledge) and suggests improvements. The project is built with a modular, pluggable agent architecture, applying design patterns, automated testing, version control and CI/CD, and is documented in line with Software Construction practices.

- **Why pivoted:** Heavy reliance on free-form LLM persona simulation makes deterministic testing, formal ADT invariants, and offline verification harder than a rule-language-driven state machine.

## 2. Exploratory Concepts (`concepts_brief.md`, 22 November 2026)
- **Self-Optimizing Agent for a Programming Lab (Smart Education & Learning):** 8-bit virtual instruction superoptimizer with ANTLR search policies.
- **Concurrency Debugger for Teaching Labs (Smart Education & Learning):** Deterministic schedule exploration to expose booking race conditions.
- **Slime-Mold Transit Network (Smart Cities & Transport):** Dynamic flow redistribution on station link closures.

## 3. Selected Direction: Imdad SE314 Closed-Loop Simulation
- Leverages `github.com/crankysmh47/imdad` + Assignment 2 IDRL grammar (`Idrl.g4`) to demonstrate ANTLR4 AST evaluation, `ExecutionGate` safety invariants, 4 ADTs with `checkRep()`, recursive graph routing (`RecursiveRouter`), bounded single-writer concurrency (`SimulationCoordinator`), and offline deterministic replay.
