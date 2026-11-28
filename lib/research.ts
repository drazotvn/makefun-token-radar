// Research tables, gathered and verified by the entry author on 2026-11-28 from DefiLlama's
// public API (the same source the sealed snapshot came from) and the public reporting cited
// per row. The sealed snapshot carries no fees, no revenue and no stablecoin record, so the
// two corrections the snapshot cannot make itself live here, each with its evidence. Every
// other figure in the model is derived from the snapshot alone at run time.

/** One protocol the cross-check proved already has a token, whatever its snapshot record says. */
export interface TokenTrap {
  slug: string;
  kind: string;
  evidence: string;
}

export const TOKEN_TRAPS: TokenTrap[] = [
  {
    slug: 'usdd',
    kind: 'live stablecoin',
    evidence: 'USDD is a USD-pegged stablecoin that has traded since 2022. The DefiLlama stablecoin registry (checked 2026-11-28) lists it with CoinGecko id "usdd" and $1,482,980,674 in circulation; the protocol record the snapshot sealed carries no token, which is the only reason the house watchlist kept it.',
  },
  {
    slug: 'doppler-finance',
    kind: 'token launched since the snapshot',
    evidence: 'The snapshot of 2026-11-14 records no token; The live DefiLlama protocol record (checked 2026-11-28) records the token XDP (CoinGecko id "doppler-finance") at a $12,233,128 market cap. The launch the radar exists to predict has already happened.',
  },
  {
    slug: 'infinifi',
    kind: 'token launched since the snapshot',
    evidence: 'The snapshot of 2026-11-14 records no token; The live DefiLlama protocol record (checked 2026-11-28) records the token INFI (CoinGecko id "infinifi-token") at a $1,097,362 market cap. The launch the radar exists to predict has already happened.',
  },
];

/** A stablecoin the cross-check kept OFF the board: below the floor, so no coverage rule needs it. */
export const EXCLUDED_STABLECOIN = {
  slug: 'aegis-yusd',
  name: 'Aegis YUSD',
  evidence: 'YUSD is a live USD stablecoin: the DefiLlama stablecoin registry (checked 2026-11-28) lists it with CoinGecko id "aegis-yusd" and $34,455,139 in circulation, against $34,465,848 of snapshot TVL. It is not ranked: its token exists.',
};

/** Trailing-year fees and the revenue the protocol itself kept, per Risk Curators member. */
export interface CuratorFees { fees1y: number; revenue1y: number; capture: number }

export const CURATOR_FEES: Record<string, CuratorFees> = {
  "9summits": { fees1y: 6624, revenue1y: 550, capture: 0.083 },
  "alphagrowth": { fees1y: 80944, revenue1y: 7882, capture: 0.0974 },
  "anthias-labs": { fees1y: 789567, revenue1y: 117924, capture: 0.1494 },
  "api3": { fees1y: 1138798, revenue1y: 48156, capture: 0.0423 },
  "armitage-by-wintermute": { fees1y: 2283229, revenue1y: 53136, capture: 0.0233 },
  "august-digital": { fees1y: 612014, revenue1y: 28324, capture: 0.0463 },
  "block-analitica": { fees1y: 643085, revenue1y: 96394, capture: 0.1499 },
  "clearstar": { fees1y: 2441207, revenue1y: 242490, capture: 0.0993 },
  "flowdesk": { fees1y: 775429, revenue1y: 72405, capture: 0.0934 },
  "galaxy-curation": { fees1y: 1576366, revenue1y: 18268, capture: 0.0116 },
  "gauntlet": { fees1y: 35190717, revenue1y: 468720, capture: 0.0133 },
  "hakutora": { fees1y: 740621, revenue1y: 111098, capture: 0.15 },
  "hyperithm": { fees1y: 3728655, revenue1y: 241394, capture: 0.0647 },
  "k3-capital": { fees1y: 7396954, revenue1y: 730135, capture: 0.0987 },
  "keyrock": { fees1y: 383826, revenue1y: 78275, capture: 0.2039 },
  "kpk": { fees1y: 1697093, revenue1y: 24285, capture: 0.0143 },
  "mev-capital": { fees1y: 2611860, revenue1y: 318750, capture: 0.122 },
  "pangolins": { fees1y: 960860, revenue1y: 78290, capture: 0.0815 },
  "re7-labs": { fees1y: 77626, revenue1y: 72348, capture: 0.932 },
  "rockawayx": { fees1y: 3317294, revenue1y: 249438, capture: 0.0752 },
  "sentora-curator": { fees1y: 51296667, revenue1y: 6109741, capture: 0.1191 },
  "sharpbyte-capital": { fees1y: 149576, revenue1y: 10153, capture: 0.0679 },
  "steakhouse-financial": { fees1y: 68166504, revenue1y: 4131496, capture: 0.0606 },
  "tau-labs": { fees1y: 338674, revenue1y: 67529, capture: 0.1994 },
  "tulipa-capital": { fees1y: 176168, revenue1y: 17646, capture: 0.1002 },
  "ultrayield-curator": { fees1y: 577, revenue1y: 44, capture: 0.0757 },
  "waterline": { fees1y: 2488822, revenue1y: 56738, capture: 0.0228 },
  "yearn-curating": { fees1y: 1086654, revenue1y: 68576, capture: 0.0631 },
};

/** Capture for a curator DefiLlama reports no fees for: the Risk Curators median of the table above. */
export const CURATOR_MEDIAN_CAPTURE = 0.0823;

/** The typical protocol's capture: median revenue/fees across the 568 protocols DefiLlama
 * reports at least $1M of trailing-year fees and positive revenue for (checked 2026-11-28). */
export const TYPICAL_CAPTURE = 0.3265;

/** A launch-probability signal from outside the snapshot: what it is, its factor, and its source. */
export interface LaunchSignal { slug: string; factor: number; note: string }

export const LAUNCH_SIGNALS: LaunchSignal[] = [
  {
    slug: 'veda',
    factor: 1.25,
    note: 'Veda ran a public points program (Veda Points, from October 2024, in seasons): a distribution ledger is the strongest public hint a protocol keeps before a launch, so its launch probability is raised a quarter. Source: the Veda points announcement of 2024-10-23 and program coverage updated 2026-11-13.',
  },
  {
    slug: 'gauntlet',
    factor: 0.55,
    note: 'Gauntlet raised a $125M Series C led by SBI Holdings in July 2026 (Fortune, 2026-07-09): a nine-figure strategic equity round from a TradFi institution is the profile of a company funding itself without a token, so its launch probability is cut nearly in half.',
  },
];
