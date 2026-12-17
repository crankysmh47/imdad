package pk.edu.imdad.model;

import java.util.Objects;

/**
 * Sealed hierarchy representing strongly typed event payloads for each {@link EventType}.
 */
public sealed interface EventPayload permits
        EventPayload.FactsPayload,
        EventPayload.PinPayload,
        EventPayload.AvailabilityPayload,
        EventPayload.TickPayload,
        EventPayload.ApprovePayload,
        EventPayload.ClosePayload,
        EventPayload.RetryPayload {

    /**
     * Payload for a {@link EventType#FACTS} event.
     * @param facts validated facts snapshot
     */
    record FactsPayload(Facts facts) implements EventPayload {
        /** Validates non-null facts. */
        public FactsPayload {
            Objects.requireNonNull(facts, "facts");
        }
    }

    /**
     * Payload for a {@link EventType#PIN} event.
     * @param pin validated pin location and confirmation flag
     */
    record PinPayload(Pin pin) implements EventPayload {
        /** Validates non-null pin. */
        public PinPayload {
            Objects.requireNonNull(pin, "pin");
        }
    }

    /**
     * Payload for a {@link EventType#AVAILABILITY} event.
     * @param unitId target unit identifier
     * @param serviceable new serviceability status
     */
    record AvailabilityPayload(String unitId, boolean serviceable) implements EventPayload {
        /** Validates unit identifier. */
        public AvailabilityPayload {
            ModelPreconditions.requireId(unitId, "data.unitId");
        }
    }

    /**
     * Payload for a {@link EventType#TICK} event.
     * @param seconds elapsed simulation seconds in [1, 3600]
     */
    record TickPayload(int seconds) implements EventPayload {
        /** Validates tick bounds [1, 3600]. */
        public TickPayload {
            if (seconds < 1 || seconds > 3600) {
                throw new DomainException(ErrorCode.VALIDATION_ERROR, "tick seconds must be in [1, 3600]", "data.seconds");
            }
        }
    }

    /**
     * Payload for a {@link EventType#APPROVE} event.
     * @param bindingId target held binding ID
     * @param expectedGeneration optimistic concurrency generation of the case
     */
    record ApprovePayload(String bindingId, long expectedGeneration) implements EventPayload {
        /** Validates binding ID and positive generation. */
        public ApprovePayload {
            ModelPreconditions.requireId(bindingId, "data.bindingId");
            ModelPreconditions.requirePositive(expectedGeneration, "data.expectedGeneration");
        }
    }

    /**
     * Payload for a {@link EventType#CLOSE} event.
     * @param reason terminal close reason
     */
    record ClosePayload(CloseReason reason) implements EventPayload {
        /** Validates non-null close reason. */
        public ClosePayload {
            Objects.requireNonNull(reason, "reason");
        }
    }

    /**
     * Payload for a {@link EventType#RETRY} event (empty object).
     */
    record RetryPayload() implements EventPayload {
    }
}
