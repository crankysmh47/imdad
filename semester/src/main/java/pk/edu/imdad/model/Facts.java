package pk.edu.imdad.model;

import java.util.Collections;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * Immutable, evidence-validated incident facts consumed by IDRL evaluation.
 *
 * @param tags validated incident tags (canonicalized immutable set)
 * @param hazards map containing all three hazard keys ({@code injury}, {@code fire}, {@code trapped})
 * @param affected optional count of affected persons (0..1,000,000)
 * @param placeText optional validated landmark/place string (nonblank, max 256 chars)
 * @param evidenceFields validated evidence field keys
 * @param flags normalized boolean bridge flags
 */
public record Facts(
        Set<Tag> tags,
        Map<Hazard, HazardStatus> hazards,
        Integer affected,
        String placeText,
        Set<String> evidenceFields,
        Set<Flag> flags
) {
    /** Allowed evidence field names per the Imdad bridge specification. */
    public static final Set<String> ALLOWED_EVIDENCE_FIELDS = Set.of(
            "tags.crash", "tags.medical", "tags.fire", "tags.other",
            "hazards.injury", "hazards.fire", "hazards.trapped",
            "affected", "place_text", "action"
    );

    /**
     * Canonicalizes collections defensively and enforces shape and cross-field consistency.
     */
    public Facts {
        tags = tags == null ? Set.of() : Collections.unmodifiableSet(tags.isEmpty() ? EnumSet.noneOf(Tag.class) : EnumSet.copyOf(tags));
        hazards = normalizeHazards(hazards);
        evidenceFields = evidenceFields == null ? Set.of() : Collections.unmodifiableSet(new TreeSet<>(evidenceFields));
        flags = flags == null ? Set.of() : Collections.unmodifiableSet(flags.isEmpty() ? EnumSet.noneOf(Flag.class) : EnumSet.copyOf(flags));
        validateConsistency(tags, hazards, affected, placeText, evidenceFields, flags);
    }

    private static Map<Hazard, HazardStatus> normalizeHazards(Map<Hazard, HazardStatus> input) {
        if (input == null || input.size() != Hazard.values().length) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, "hazards must contain exactly injury, fire, trapped", "data.hazards");
        }
        EnumMap<Hazard, HazardStatus> copy = new EnumMap<>(Hazard.class);
        for (Hazard h : Hazard.values()) {
            HazardStatus status = input.get(h);
            if (status == null) {
                throw new DomainException(ErrorCode.VALIDATION_ERROR, "Missing hazard key: " + h.wire(), "data.hazards." + h.wire());
            }
            copy.put(h, status);
        }
        return Collections.unmodifiableMap(copy);
    }

    private static void validateConsistency(
            Set<Tag> tags,
            Map<Hazard, HazardStatus> hazards,
            Integer affected,
            String placeText,
            Set<String> evidenceFields,
            Set<Flag> flags
    ) {
        for (String field : evidenceFields) {
            if (field == null || !ALLOWED_EVIDENCE_FIELDS.contains(field)) {
                throw new DomainException(
                        ErrorCode.VALIDATION_ERROR,
                        "Unknown evidence field: " + field,
                        "data.evidenceFields"
                );
            }
        }
        if (affected != null && (affected < 0 || affected > ModelPreconditions.MAX_AFFECTED)) {
            throw new DomainException(
                    ErrorCode.VALIDATION_ERROR,
                    "affected must be in [0, " + ModelPreconditions.MAX_AFFECTED + "]",
                    "data.affected"
            );
        }
        if (affected != null && !evidenceFields.contains("affected")) {
            throw new DomainException(
                    ErrorCode.VALIDATION_ERROR,
                    "Non-null affected requires 'affected' in evidenceFields",
                    "data.affected"
            );
        }
        if (placeText != null) {
            if (placeText.isBlank() || placeText.length() > ModelPreconditions.MAX_PLACE_LENGTH) {
                throw new DomainException(
                        ErrorCode.VALIDATION_ERROR,
                        "placeText must be nonblank and at most " + ModelPreconditions.MAX_PLACE_LENGTH + " chars",
                        "data.placeText"
                );
            }
            if (!evidenceFields.contains("place_text")) {
                throw new DomainException(
                        ErrorCode.VALIDATION_ERROR,
                        "Non-null placeText requires 'place_text' in evidenceFields",
                        "data.placeText"
                );
            }
        }
        for (Hazard h : Hazard.values()) {
            HazardStatus status = hazards.get(h);
            if ((status == HazardStatus.REPORTED || status == HazardStatus.DENIED)
                    && !evidenceFields.contains("hazards." + h.wire())) {
                throw new DomainException(
                        ErrorCode.VALIDATION_ERROR,
                        "Hazard " + h.wire() + "=" + status.wire() + " requires 'hazards." + h.wire() + "' evidence",
                        "data.hazards." + h.wire()
                );
            }
        }
        HazardStatus fireStatus = hazards.get(Hazard.FIRE);
        for (Tag tag : tags) {
            if (tag == Tag.FIRE) {
                boolean hasTagEv = evidenceFields.contains("tags.fire");
                boolean derivedFire = fireStatus == HazardStatus.REPORTED && evidenceFields.contains("hazards.fire");
                if (!hasTagEv && !derivedFire) {
                    throw new DomainException(
                            ErrorCode.VALIDATION_ERROR,
                            "Tag 'fire' requires 'tags.fire' evidence or evidenced reported fire",
                            "data.tags"
                    );
                }
            } else if (!evidenceFields.contains("tags." + tag.wire())) {
                throw new DomainException(
                        ErrorCode.VALIDATION_ERROR,
                        "Tag '" + tag.wire() + "' requires 'tags." + tag.wire() + "' in evidenceFields",
                        "data.tags"
                );
            }
        }
        if (fireStatus == HazardStatus.REPORTED && !tags.contains(Tag.FIRE)) {
            throw new DomainException(
                    ErrorCode.VALIDATION_ERROR,
                    "hazards.fire=reported requires 'fire' tag",
                    "data.tags"
            );
        }
        if (fireStatus == HazardStatus.DENIED && tags.contains(Tag.FIRE)) {
            throw new DomainException(
                    ErrorCode.VALIDATION_ERROR,
                    "hazards.fire=denied forbids 'fire' tag",
                    "data.tags"
            );
        }
        if (flags.contains(Flag.FIRE_TAG_SUPPRESSED)) {
            if (!evidenceFields.contains("tags.fire") || fireStatus != HazardStatus.DENIED) {
                throw new DomainException(
                        ErrorCode.VALIDATION_ERROR,
                        "fire_tag_suppressed requires 'tags.fire' evidence and hazards.fire=denied",
                        "data.flags"
                );
            }
        }
        if ((flags.contains(Flag.EXPLICIT_REFERRAL) || flags.contains(Flag.EXPLICIT_NON_EMERGENCY))
                && !evidenceFields.contains("action")) {
            throw new DomainException(
                    ErrorCode.VALIDATION_ERROR,
                    "Explicit action flags require 'action' in evidenceFields",
                    "data.flags"
            );
        }
    }
}
