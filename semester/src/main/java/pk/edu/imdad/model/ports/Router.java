package pk.edu.imdad.model.ports;

import java.util.List;
import pk.edu.imdad.model.Candidate;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.WorldView;
import pk.edu.imdad.model.ZoneGraphView;

/**
 * Deterministic recursive graph router ranking unit candidates across a connected component.
 */
public interface Router {
    /**
     * Ranks all reachable units matching {@code capability} from {@code targetZoneId} across
     * the full connected component of {@code graph} using unit availability in {@code world}.
     *
     * @param graph immutable zone graph projection
     * @param world immutable world snapshot
     * @param targetZoneId incident zone ID
     * @param capability required unit capability
     * @return eligible candidates ordered by {@code (etaSeconds, unitId)}
     */
    List<Candidate> rank(ZoneGraphView graph, WorldView world, String targetZoneId, Capability capability);
}
