package pk.edu.imdad.model.ports;

import java.util.List;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.EventEnvelope;
import pk.edu.imdad.model.Receipt;
import pk.edu.imdad.model.WorldView;

/**
 * Single-writer simulation coordinator processing serialized commands and publishing immutable world snapshots.
 */
public interface Coordinator {
    /**
     * Submits a single validated command event to the coordinator queue and awaits its commit receipt.
     *
     * @param event validated command envelope
     * @return commit or idempotent replay receipt
     */
    Receipt submit(EventEnvelope event);

    /**
     * Submits an ordered batch of events executed atomically as one planning cycle.
     *
     * @param runId active run identifier
     * @param batchEventId unique batch identifier
     * @param events ordered child events ({@code facts}, {@code pin}, {@code availability} only)
     * @return commit receipt for the entire batch
     */
    Receipt submitBatch(String runId, String batchEventId, List<EventEnvelope> events);

    /**
     * Returns the latest atomically published immutable world snapshot.
     *
     * @return immutable {@link WorldView}
     */
    WorldView snapshot();

    /**
     * Atomically replaces the active policy if {@code expectedHash} matches the current policy hash,
     * then re-evaluates all open cases.
     *
     * @param policy compiled replacement policy
     * @param expectedHash expected current policy SHA-256 hex digest
     * @return commit receipt for the policy activation
     */
    Receipt replace(CompiledPolicy policy, String expectedHash);

    /**
     * Atomically replaces the active policy under an explicit {@code (runId, eventId)} idempotency key.
     *
     * @param policy compiled replacement policy
     * @param expectedHash expected current policy SHA-256 hex digest
     * @param runId active run identifier
     * @param eventId unique activation event identifier
     * @return commit or idempotent replay receipt
     */
    Receipt replace(CompiledPolicy policy, String expectedHash, String runId, String eventId);
}
