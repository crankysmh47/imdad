package pk.edu.imdad.agent;

/**
 * Agent role responsible for deduplicated shortage escalations and manual-review alerts.
 */
public final class EscalationAgent {
    /** Continuous shortage duration before emitting one escalation per episode. */
    public static final long SHORTAGE_ESCALATION_SECONDS = 60L;

    /**
     * Creates an escalation agent.
     */
    public EscalationAgent() {
    }
}
