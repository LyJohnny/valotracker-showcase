// Shapes of the Riot storefront response (only fields we use).

export interface RawOffer {
  OfferID: string;
  Cost: Record<string, number>;
  Rewards: { ItemTypeID: string; ItemID: string; Quantity: number }[];
}

export interface RawBundleItem {
  Item: { ItemTypeID: string; ItemID: string; Amount: number };
  BasePrice: number;
  CurrencyID: string;
  DiscountPercent: number;
  DiscountedPrice: number;
  IsPromoItem: boolean;
}

export interface RawBundle {
  ID: string;
  DataAssetID: string;
  CurrencyID: string;
  Items: RawBundleItem[];
  TotalBaseCost?: Record<string, number>;
  TotalDiscountedCost?: Record<string, number>;
  DurationRemainingInSeconds: number;
  WholesaleOnly: boolean;
}

export interface RawStorefront {
  FeaturedBundle: { Bundle: RawBundle; Bundles?: RawBundle[]; BundleRemainingDurationInSeconds: number };
  SkinsPanelLayout: {
    SingleItemOffers: string[];
    SingleItemStoreOffers: RawOffer[];
    SingleItemOffersRemainingDurationInSeconds: number;
  };
  BonusStore?: {
    BonusStoreOffers: { BonusOfferID: string; Offer: RawOffer; DiscountPercent: number; DiscountCosts: Record<string, number> }[];
    BonusStoreRemainingDurationInSeconds: number;
  };
  /** The Accessories tab: sprays, buddies, cards and titles for Kingdom Credits, rotating weekly. */
  AccessoryStore?: {
    AccessoryStoreOffers: { ContractID: string; Offer: RawOffer }[];
    AccessoryStoreRemainingDurationInSeconds: number;
    StorefrontID: string;
  };
}
