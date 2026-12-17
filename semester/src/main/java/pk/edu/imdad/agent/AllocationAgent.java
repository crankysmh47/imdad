package pk.edu.imdad.agent;

import java.util.Objects;
import pk.edu.imdad.model.Candidate;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.WorldView;
import pk.edu.imdad.model.ZoneGraphView;
import pk.edu.imdad.sim.RecursiveRouter;
import java.util.List;

/**
 * Agent role responsible for recursive candidate routing and serial claim selection.
 */
public final class AllocationAgent {
    private final RecursiveRouter router;

    /**
     * Constructs an allocation agent using {@code router}.
     * @param router recursive graph router
     */
    public AllocationAgent(RecursiveRouter router) {
        this.router = Objects.requireNonNull(router, "router");
    }

    /**
     * Computes ranked candidates (including exclusion reasons) for {@code capability} at {@code zoneId}.
     *
     * @param graph immutable zone graph
     * @param world immutable world snapshot
     * @param zoneId incident zone ID
     * @param capability requested capability
     * @return ranked candidate list
     */
    public List<Candidate> rankCandidates(ZoneGraphView graph, WorldView world, String zoneId, Capability capability) {
        return router.rankAllWithExclusions(graph, world, zoneId, capability);
    }
}
