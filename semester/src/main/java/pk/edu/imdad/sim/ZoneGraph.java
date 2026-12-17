package pk.edu.imdad.sim;

import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import pk.edu.imdad.model.DomainException;
import pk.edu.imdad.model.ErrorCode;
import pk.edu.imdad.model.ModelPreconditions;
import pk.edu.imdad.model.ZoneGraphView;

/**
 * Mutable encapsulated ADT representing zone reachability and per-unit travel ETAs.
 */
public final class ZoneGraph {
    /** Maximum allowed zones in a graph. */
    public static final int MAX_ZONES = 64;

    private final TreeSet<String> zones = new TreeSet<>();
    private final TreeMap<String, TreeSet<String>> adjacency = new TreeMap<>();
    private final TreeMap<String, TreeMap<String, Integer>> etaMatrix = new TreeMap<>();

    /**
     * Constructs a validated zone graph from zones, symmetric edges, and ETA table.
     *
     * <p>Precondition: {@code zones} has 1..64 valid IDs, {@code edges} has pairs of known distinct zones,
     * and {@code etaMatrix} contains nonnegative ETAs to known zones.
     * <p>Postcondition: this graph owns deep defensive copies of all inputs and satisfies {@code checkRep()}.
     *
     * @param zones nonempty set of up to 64 zone IDs
     * @param edges undirected edge list as zone pairs
     * @param etaMatrix nested {@code unitId -> (zoneId -> etaSeconds)}
     * @throws DomainException if any zone, edge, or ETA violates contract bounds
     */
    public ZoneGraph(Set<String> zones, List<List<String>> edges, Map<String, Map<String, Integer>> etaMatrix) {
        if (zones == null || zones.isEmpty() || zones.size() > MAX_ZONES) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "ZoneGraph requires 1..64 zones", "zones");
        }
        for (String z : zones) {
            ModelPreconditions.requireId(z, "zones");
            this.zones.add(z);
            this.adjacency.put(z, new TreeSet<>());
        }
        if (edges != null) {
            for (List<String> pair : edges) {
                if (pair == null || pair.size() != 2) {
                    throw new DomainException(ErrorCode.VALIDATION_ERROR, "Each edge must have 2 zone IDs", "edges");
                }
                String u = pair.get(0);
                String v = pair.get(1);
                if (!this.zones.contains(u) || !this.zones.contains(v)) {
                    throw new DomainException(ErrorCode.VALIDATION_ERROR, "Edge references unknown zone: " + pair, "edges");
                }
                if (u.equals(v)) {
                    throw new DomainException(ErrorCode.VALIDATION_ERROR, "Self-edge not allowed: " + u, "edges");
                }
                this.adjacency.get(u).add(v);
                this.adjacency.get(v).add(u);
            }
        }
        if (etaMatrix != null) {
            for (Map.Entry<String, Map<String, Integer>> entry : etaMatrix.entrySet()) {
                String unitId = ModelPreconditions.requireId(entry.getKey(), "etaMatrix.unitId");
                TreeMap<String, Integer> unitEtas = new TreeMap<>();
                if (entry.getValue() != null) {
                    for (Map.Entry<String, Integer> ze : entry.getValue().entrySet()) {
                        String zoneId = ze.getKey();
                        Integer eta = ze.getValue();
                        if (!this.zones.contains(zoneId)) {
                            throw new DomainException(ErrorCode.VALIDATION_ERROR, "ETA references unknown zone: " + zoneId, "etaMatrix");
                        }
                        if (eta != null) {
                            if (eta < 0) {
                                throw new DomainException(ErrorCode.VALIDATION_ERROR, "ETA cannot be negative", "etaMatrix");
                            }
                            unitEtas.put(zoneId, eta);
                        }
                    }
                }
                this.etaMatrix.put(unitId, unitEtas);
            }
        }
        assert checkRep();
    }

    private ZoneGraph(ZoneGraph source) {
        this.zones.addAll(source.zones);
        for (Map.Entry<String, TreeSet<String>> e : source.adjacency.entrySet()) {
            this.adjacency.put(e.getKey(), new TreeSet<>(e.getValue()));
        }
        for (Map.Entry<String, TreeMap<String, Integer>> e : source.etaMatrix.entrySet()) {
            this.etaMatrix.put(e.getKey(), new TreeMap<>(e.getValue()));
        }
        assert checkRep();
    }

    private boolean checkRep() {
        if (zones.isEmpty() || zones.size() > MAX_ZONES) {
            return false;
        }
        if (!adjacency.keySet().equals(zones)) {
            return false;
        }
        for (Map.Entry<String, TreeSet<String>> e : adjacency.entrySet()) {
            String u = e.getKey();
            for (String v : e.getValue()) {
                if (u.equals(v) || !zones.contains(v)) {
                    return false;
                }
                TreeSet<String> reverse = adjacency.get(v);
                if (reverse == null || !reverse.contains(u)) {
                    return false;
                }
            }
        }
        for (Map.Entry<String, TreeMap<String, Integer>> e : etaMatrix.entrySet()) {
            if (e.getKey() == null || !ModelPreconditions.ID_PATTERN.matcher(e.getKey()).matches()) {
                return false;
            }
            for (Map.Entry<String, Integer> ze : e.getValue().entrySet()) {
                if (!zones.contains(ze.getKey()) || ze.getValue() == null || ze.getValue() < 0) {
                    return false;
                }
            }
        }
        return true;
    }

    /**
     * Returns an independent deep copy of this zone graph.
     *
     * <p>Precondition: {@code checkRep()} holds.
     * <p>Postcondition: mutations to the returned instance do not affect this graph.
     *
     * @return deep copy of this {@code ZoneGraph}
     */
    public ZoneGraph copy() {
        assert checkRep();
        try {
            return new ZoneGraph(this);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Checks whether {@code zoneId} is a known zone in this graph.
     *
     * <p>Precondition: {@code checkRep()} holds.
     * <p>Postcondition: graph state is unchanged.
     *
     * @param zoneId zone identifier
     * @return true if {@code zoneId} exists
     */
    public boolean containsZone(String zoneId) {
        assert checkRep();
        try {
            return zoneId != null && zones.contains(zoneId);
        } finally {
            assert checkRep();
        }
    }

    /**
     * Returns an immutable deep-copied projection of this graph.
     *
     * <p>Precondition: {@code checkRep()} holds.
     * <p>Postcondition: returned view is completely immutable and decoupled from internal state.
     *
     * @return immutable {@link ZoneGraphView}
     */
    public ZoneGraphView snapshot() {
        assert checkRep();
        try {
            Map<String, List<String>> adjCopy = new LinkedHashMap<>();
            for (Map.Entry<String, TreeSet<String>> e : adjacency.entrySet()) {
                adjCopy.put(e.getKey(), List.copyOf(e.getValue()));
            }
            Map<String, Map<String, Integer>> etaCopy = new LinkedHashMap<>();
            for (Map.Entry<String, TreeMap<String, Integer>> e : etaMatrix.entrySet()) {
                etaCopy.put(e.getKey(), Collections.unmodifiableMap(new HashMap<>(e.getValue())));
            }
            return new ZoneGraphView(Set.copyOf(zones), adjCopy, etaCopy);
        } finally {
            assert checkRep();
        }
    }
}
