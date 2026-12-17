package pk.edu.imdad.idrl;

import java.util.Objects;
import pk.edu.imdad.model.Action;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.Urgency;

/**
 * Sealed AST hierarchy for IDRL rule effects.
 */
public sealed interface Effect extends IdrlNode permits
        Effect.Dispatch,
        Effect.SetAction,
        Effect.SetUrgency,
        Effect.Note {

    /**
     * Requests a unit capability without mutating fleet state directly.
     * @param capability requested capability
     * @param span source span
     */
    record Dispatch(Capability capability, SourceSpan span) implements Effect {
        /** Validates non-null capability and span. */
        public Dispatch {
            Objects.requireNonNull(capability, "capability");
            Objects.requireNonNull(span, "span");
        }
    }

    /**
     * Proposes a triage action (first matching rule wins).
     * @param action proposed action
     * @param span source span
     */
    record SetAction(Action action, SourceSpan span) implements Effect {
        /** Validates non-null action and span. */
        public SetAction {
            Objects.requireNonNull(action, "action");
            Objects.requireNonNull(span, "span");
        }
    }

    /**
     * Proposes a triage urgency (first matching rule wins).
     * @param urgency proposed urgency
     * @param span source span
     */
    record SetUrgency(Urgency urgency, SourceSpan span) implements Effect {
        /** Validates non-null urgency and span. */
        public SetUrgency {
            Objects.requireNonNull(urgency, "urgency");
            Objects.requireNonNull(span, "span");
        }
    }

    /**
     * Emits an informational note into the decision trace.
     * @param text validated nonblank note text
     * @param span source span
     */
    record Note(String text, SourceSpan span) implements Effect {
        /** Validates nonblank note text and span. */
        public Note {
            if (text == null || text.isBlank()) {
                throw new IllegalArgumentException("note text must be nonblank");
            }
            Objects.requireNonNull(span, "span");
        }
    }
}
