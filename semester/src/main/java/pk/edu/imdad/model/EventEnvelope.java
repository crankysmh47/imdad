package pk.edu.imdad.model;

import java.util.Objects;

/**
 * Immutable validated event command envelope entering the simulation coordinator.
 *
 * @param runId simulation run identifier
 * @param eventId unique event identifier within the run
 * @param type event command type
 * @param caseId case identifier (required for case events, null for global events)
 * @param revision facts revision (required positive for {@code facts}, null otherwise)
 * @param data typed event payload matching {@code type}
 * @param canonicalPayloadHash SHA-256 hex digest of the canonicalized typed payload for idempotency checks
 */
public record EventEnvelope(
        String runId,
        String eventId,
        EventType type,
        String caseId,
        Long revision,
        EventPayload data,
        String canonicalPayloadHash
) {
    /**
     * Enforces structural envelope rules across event types.
     */
    public EventEnvelope {
        ModelPreconditions.requireId(runId, "runId");
        ModelPreconditions.requireId(eventId, "eventId");
        Objects.requireNonNull(type, "type");
        Objects.requireNonNull(data, "data");
        ModelPreconditions.requireSha256Hex(canonicalPayloadHash, "canonicalPayloadHash");
        validateCombination(type, caseId, revision, data);
    }

    private static void validateCombination(EventType type, String caseId, Long revision, EventPayload data) {
        boolean expectsCase = switch (type) {
            case FACTS, PIN, APPROVE, CLOSE, RETRY -> true;
            case AVAILABILITY, TICK -> false;
        };
        if (expectsCase) {
            if (caseId == null) {
                throw new DomainException(ErrorCode.VALIDATION_ERROR, "caseId is required for type " + type.wire(), "caseId");
            }
            ModelPreconditions.requireId(caseId, "caseId");
        } else if (caseId != null) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "caseId is not allowed for type " + type.wire(), "caseId");
        }

        if (type == EventType.FACTS) {
            if (revision == null || revision <= 0) {
                throw new DomainException(ErrorCode.VALIDATION_ERROR, "positive revision is required for facts", "revision");
            }
        } else if (revision != null) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "revision is only allowed for type facts", "revision");
        }

        boolean payloadMatches = switch (type) {
            case FACTS -> data instanceof EventPayload.FactsPayload;
            case PIN -> data instanceof EventPayload.PinPayload;
            case AVAILABILITY -> data instanceof EventPayload.AvailabilityPayload;
            case TICK -> data instanceof EventPayload.TickPayload;
            case APPROVE -> data instanceof EventPayload.ApprovePayload;
            case CLOSE -> data instanceof EventPayload.ClosePayload;
            case RETRY -> data instanceof EventPayload.RetryPayload;
        };
        if (!payloadMatches) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "data payload does not match event type " + type.wire(), "data");
        }
    }
}
