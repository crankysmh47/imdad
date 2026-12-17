package pk.edu.imdad.sim;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import pk.edu.imdad.idrl.IdrlCompiler;
import pk.edu.imdad.model.Candidate;
import pk.edu.imdad.model.Capability;
import pk.edu.imdad.model.Compilation;
import pk.edu.imdad.model.CompiledPolicy;
import pk.edu.imdad.model.UnitSnapshot;
import pk.edu.imdad.model.UnitStatus;
import pk.edu.imdad.model.WorldView;
import pk.edu.imdad.model.ZoneGraphView;

class ZoneGraphAndRouterTest {

    private final RecursiveRouter router = new RecursiveRouter();

    private static CompiledPolicy defaultPolicy() throws Exception {
        String src = Files.readString(Path.of("src/main/resources/policies/default.idrl"), StandardCharsets.UTF_8);
        return assertInstanceOf(Compilation.Success.class, new IdrlCompiler().compile(src)).policy();
    }

    @Test
    void searchesWholeConnectedComponentIncludingCyclesAndOrdersByEtaThenId() throws Exception {
        var fix = WorldFixtures.demo();
        ZoneGraphView g = fix.graph().snapshot();
        WorldView w = new WorldView("r1", 0, 0, defaultPolicy().summary(), List.of(), fix.units(), List.of(), List.of(), List.of(), List.of());

        // From RWP: RWP-A1 (240), SAD-A2 (360), ISB-A3 (720) - must search through cycles RWP-SAD-CHK-SAT-ISB
        List<Candidate> rwpAmb = router.rank(g, w, "RWP", Capability.AMBULANCE);
        assertEquals(List.of("RWP-A1", "SAD-A2", "ISB-A3"), rwpAmb.stream().map(Candidate::unitId).toList());
        assertEquals(List.of(240, 360, 720), rwpAmb.stream().map(Candidate::etaSeconds).toList());

        // From SAT: ISB-A3 (480) beats RWP-A1 (450)? Wait: SAT ETAs: SAD-A2=400, RWP-A1=450, ISB-A3=480
        List<Candidate> satAmb = router.rank(g, w, "SAT", Capability.AMBULANCE);
        assertEquals(List.of("SAD-A2", "RWP-A1", "ISB-A3"), satAmb.stream().map(Candidate::unitId).toList());

        // Disconnected zone ISO yields empty candidates (no straight-line fallback)
        List<Candidate> isoAmb = router.rank(g, w, "ISO", Capability.AMBULANCE);
        assertTrue(isoAmb.isEmpty());
    }

    @Test
    void remoteUnitBeatsLocalWhenEtaLowerAndTiesBreakLexically() throws Exception {
        ZoneGraph custom = new ZoneGraph(
                Set.of("Z1", "Z2", "Z3"),
                List.of(List.of("Z1", "Z2"), List.of("Z2", "Z3")),
                Map.of(
                        "U_LOCAL", Map.of("Z1", 500, "Z2", 200, "Z3", 300),
                        "U_REMOTE_B", Map.of("Z1", 120, "Z2", 100, "Z3", 50),
                        "U_REMOTE_A", Map.of("Z1", 120, "Z2", 100, "Z3", 50),
                        "U_OFF_DUTY", Map.of("Z1", 10, "Z2", 10, "Z3", 10)
                )
        );
        List<UnitSnapshot> units = List.of(
                new UnitSnapshot("U_LOCAL", "Z1", Capability.AMBULANCE, true, UnitStatus.AVAILABLE),
                new UnitSnapshot("U_REMOTE_B", "Z3", Capability.AMBULANCE, true, UnitStatus.AVAILABLE),
                new UnitSnapshot("U_REMOTE_A", "Z3", Capability.AMBULANCE, true, UnitStatus.AVAILABLE),
                new UnitSnapshot("U_OFF_DUTY", "Z1", Capability.AMBULANCE, false, UnitStatus.UNAVAILABLE)
        );
        WorldView w = new WorldView("r1", 0, 0, defaultPolicy().summary(), List.of(), units, List.of(), List.of(), List.of(), List.of());

        List<Candidate> ranked = router.rank(custom.snapshot(), w, "Z1", Capability.AMBULANCE);
        assertEquals(List.of("U_REMOTE_A", "U_REMOTE_B", "U_LOCAL"), ranked.stream().map(Candidate::unitId).toList());
        assertEquals(List.of(120, 120, 500), ranked.stream().map(Candidate::etaSeconds).toList());

        // Empty roster yields empty candidates
        WorldView emptyWorld = new WorldView("r1", 0, 0, defaultPolicy().summary(), List.of(), List.of(), List.of(), List.of(), List.of(), List.of());
        assertTrue(router.rank(custom.snapshot(), emptyWorld, "Z1", Capability.AMBULANCE).isEmpty());
    }
}
