package pk.edu.imdad.model;

/**
 * Simulated incident pin within synthetic Rawalpindi/Islamabad sandbox bounds.
 *
 * @param zoneId known simulator zone ID
 * @param lon longitude in [72.8, 73.3]
 * @param lat latitude in [33.4, 33.9]
 * @param confirmed true only after an explicit simulator pin confirmation event
 */
public record Pin(
        String zoneId,
        double lon,
        double lat,
        boolean confirmed
) {
    /**
     * Validates zone identifier and finite sandbox coordinates.
     */
    public Pin {
        ModelPreconditions.requireId(zoneId, "data.zoneId");
        if (!Double.isFinite(lon) || lon < ModelPreconditions.MIN_LON || lon > ModelPreconditions.MAX_LON) {
            throw new DomainException(
                    ErrorCode.VALIDATION_ERROR,
                    "lon must be finite within [" + ModelPreconditions.MIN_LON + ", " + ModelPreconditions.MAX_LON + "]",
                    "data.lon"
            );
        }
        if (!Double.isFinite(lat) || lat < ModelPreconditions.MIN_LAT || lat > ModelPreconditions.MAX_LAT) {
            throw new DomainException(
                    ErrorCode.VALIDATION_ERROR,
                    "lat must be finite within [" + ModelPreconditions.MIN_LAT + ", " + ModelPreconditions.MAX_LAT + "]",
                    "data.lat"
            );
        }
    }
}
