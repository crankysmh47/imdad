package pk.edu.imdad.model;

/**
 * Stable machine-readable error codes mapped to HTTP statuses in the simulation API.
 */
public enum ErrorCode {
    INVALID_JSON(400),
    UNSUPPORTED_MEDIA_TYPE(415),
    PAYLOAD_TOO_LARGE(413),
    FORBIDDEN_ORIGIN(403),
    NOT_FOUND(404),
    VALIDATION_ERROR(422),
    INVALID_POLICY(422),
    STALE_REVISION(409),
    STALE_GENERATION(409),
    STALE_POLICY_HASH(409),
    STALE_RUN(409),
    IDEMPOTENCY_CONFLICT(409),
    ASSIGNMENT_CONFLICT(409),
    CASE_CLOSED(409),
    CAPACITY_EXCEEDED(503),
    CYCLE_TIMEOUT(503),
    INTERNAL_ERROR(500);

    private final int httpStatus;

    ErrorCode(int httpStatus) {
        this.httpStatus = httpStatus;
    }

    /**
     * Returns the HTTP status code associated with this error code.
     * @return HTTP status code
     */
    public int httpStatus() {
        return httpStatus;
    }
}
