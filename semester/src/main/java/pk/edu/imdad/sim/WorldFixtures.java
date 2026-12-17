package pk.edu.imdad.sim;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.UnitSnapshot;
import pk.edu.imdad.model.UnitStatus;

/**
 * Deterministic synthetic Rawalpindi/Islamabad graph and unit roster fixtures ({@code demo} and {@code stress}).
 */
public final class WorldFixtures {
    /**
     * Immutable fixture bundle pairing a {@link ZoneGraph} and initial unit roster.
     *
     * @param name fixture name ({@code demo} or {@code stress})
     * @param graph synthetic zone graph
     * @param units initial unit roster
     */
    public record Fixture(String name, ZoneGraph graph, List<UnitSnapshot> units) {
        /** Copies unit roster immutably. */
        public Fixture {
            units = units == null ? List.of() : List.copyOf(units);
        }
    }

    private static final Set<String> ZONES = Set.of("RWP", "SAD", "SAT", "CHK", "ISB", "ISO");
    private static final List<List<String>> EDGES = List.of(
            List.of("RWP", "SAD"),
            List.of("RWP", "SAT"),
            List.of("SAD", "CHK"),
            List.of("SAT", "CHK"),
            List.of("SAT", "ISB")
    );

    private WorldFixtures() {
    }

    /**
     * Builds the Part 3.2 synthetic 6-zone, 5-unit demonstration fixture.
     * @return demo fixture
     */
    public static Fixture demo() {
        Map<String, Map<String, Integer>> eta = new LinkedHashMap<>();
        eta.put("RWP-A1", Map.of("RWP", 240, "SAD", 420, "SAT", 450, "CHK", 600, "ISB", 980));
        eta.put("SAD-A2", Map.of("RWP", 360, "SAD", 150, "SAT", 400, "CHK", 300, "ISB", 850));
        eta.put("ISB-A3", Map.of("RWP", 720, "SAD", 800, "SAT", 480, "CHK", 760, "ISB", 130));
        eta.put("SAT-F1", Map.of("RWP", 390, "SAD", 430, "SAT", 100, "CHK", 315, "ISB", 450));
        eta.put("CHK-R1", Map.of("RWP", 480, "SAD", 310, "SAT", 340, "CHK", 110, "ISB", 780));

        List<UnitSnapshot> units = List.of(
                new UnitSnapshot("RWP-A1", "RWP", Capability.AMBULANCE, true, UnitStatus.AVAILABLE),
                new UnitSnapshot("SAD-A2", "SAD", Capability.AMBULANCE, true, UnitStatus.AVAILABLE),
                new UnitSnapshot("ISB-A3", "ISB", Capability.AMBULANCE, true, UnitStatus.AVAILABLE),
                new UnitSnapshot("SAT-F1", "SAT", Capability.FIRE, true, UnitStatus.AVAILABLE),
                new UnitSnapshot("CHK-R1", "CHK", Capability.RESCUE, true, UnitStatus.AVAILABLE)
        );
        return new Fixture("demo", new ZoneGraph(ZONES, EDGES, eta), units);
    }

    /**
     * Builds the Part 5.2 stress fixture with 10 ambulances {@code A01}..{@code A10} at {@code RWP}.
     * @return stress fixture
     */
    public static Fixture stress() {
        Map<String, Map<String, Integer>> eta = new LinkedHashMap<>();
        List<UnitSnapshot> units = new ArrayList<>(10);
        for (int i = 1; i <= 10; i++) {
            String id = String.format("A%02d", i);
            int rwpEta = 100 + i; // 101..110
            eta.put(id, Map.of("RWP", rwpEta, "SAD", rwpEta + 100, "SAT", rwpEta + 150, "CHK", rwpEta + 250, "ISB", rwpEta + 400));
            units.add(new UnitSnapshot(id, "RWP", Capability.AMBULANCE, true, UnitStatus.AVAILABLE));
        }
        return new Fixture("stress", new ZoneGraph(ZONES, EDGES, eta), units);
    }
}
