export interface MapLatLng {
  latitude: number;
  longitude: number;
}

export interface MapPlaceSummary {
  placeId: string;
  provider: "google_places" | "photon";
  name: string;
  formattedAddress?: string;
  location: MapLatLng;
  types?: string[];
  googleMapsUri?: string;
  /** Enterprise fields, populated when detailTier is "enterprise" or via getPlaceDetails. */
  rating?: number;
  userRatingCount?: number;
  openNow?: boolean;
  weekdayDescriptions?: string[];
  nationalPhoneNumber?: string;
  websiteUri?: string;
}

export interface MapSearchTextInput {
  query: string;
  locationBias?: MapLatLng & { radiusMeters?: number };
  languageCode?: string;
  maxResultCount?: number;
}

export interface MapSearchNearbyInput {
  latitude: number;
  longitude: number;
  radiusMeters?: number;
  includedTypes?: string[];
  languageCode?: string;
  maxResultCount?: number;
}

export interface MapPlaceDetailsInput {
  placeId: string;
  languageCode?: string;
}

export interface MapPlacesSearchResult {
  provider: "google_places" | "photon";
  cached: boolean;
  fallbackReason?: string;
  places: MapPlaceSummary[];
}

export interface MapPlaceDetailsResult {
  provider: "google_places" | "photon";
  cached: boolean;
  place: MapPlaceSummary | null;
}

export interface MapToolsPort {
  isEnabled(): boolean;
  canAccess(context: { isAdmin: boolean }): boolean;
  searchText(input: MapSearchTextInput): Promise<MapPlacesSearchResult>;
  searchNearby(input: MapSearchNearbyInput): Promise<MapPlacesSearchResult>;
  getPlaceDetails(input: MapPlaceDetailsInput): Promise<MapPlaceDetailsResult>;
}
