-- New requests carry a canonical country; keep same-country feed filtering indexed.
CREATE INDEX "ServiceRequest_countryCode_status_locationCityKey_idx"
 ON "ServiceRequest"("countryCode", "status", "locationCityKey");
