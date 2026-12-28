/** A share is scoped to one booking. Only the provider receives its ID. */
export interface TechnicianShare {
  shareId: string;
}

export interface TechnicianCoordinates {
  lat: number;
  lng: number;
  accuracyMeters: number;
}

export interface TechnicianLocation {
  point: (TechnicianCoordinates & { updatedAt: string }) | null;
  /** Remaining lifetime on the server, independent of client wall-clock skew. */
  remainingMs: number;
}
