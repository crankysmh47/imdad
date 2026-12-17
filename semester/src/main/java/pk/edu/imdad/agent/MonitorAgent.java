package pk.edu.imdad.agent;

/**
 * Agent role responsible for detecting unit loss, hold expiry, and claim invalidations.
 */
public final class MonitorAgent {
    /** Hold lifetime in simulated seconds. */
    public static final long HOLD_TTL_SECONDS = 120L;

    /**
     * Creates a monitor agent.
     */
    public MonitorAgent() {
    }
}
