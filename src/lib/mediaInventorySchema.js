export const MEDIA_CATEGORIES = [
  { id: "outdoor", value: "Outdoor", label: "Outdoor & OOH" },
  { id: "print", value: "Print", label: "Print Media (Newspaper / Magazine)" },
  { id: "digital", value: "Digital", label: "Digital & CTV" },
  { id: "radio", value: "Radio", label: "Radio & FM" },
  { id: "television", value: "Television", label: "Television" },
  { id: "cinema", value: "Cinema", label: "Cinema Screens" },
  { id: "transit", value: "Transit", label: "Transit & Aviation" },
  { id: "event", value: "Event or Venue", label: "Events, BTL & Venues" },
  { id: "influencer", value: "Influencer-Creator", label: "Influencer & Creator" },
  { id: "other", value: "Other", label: "Other Media" },
];

export const SUBCATEGORIES_BY_CATEGORY = {
  Outdoor: [
    "Billboard",
    "Hoarding",
    "Unipole",
    "Bus Shelter",
    "Bus Branding",
    "Metro/Train",
    "Gantries",
    "Kiosks",
    "Wallscape",
    "Building Wrap",
    "Digital OOH",
    "Utilities",
    "Roadside Media",
    "Transit Shelter",
    "Cab Branding",
    "Branding Packages",
    "City Packages",
    "Custom Format",
  ],
  Print: [
    "Newspaper Main Edition",
    "Newspaper Supplement",
    "Business Magazine",
    "Lifestyle Magazine",
    "Trade Journal",
    "Custom Format",
  ],
  Digital: [
    "Display Banner",
    "Native & Content",
    "Connected TV (CTV)",
    "OTT Video Pre-Roll",
    "Newsletter Sponsorship",
    "Custom Format",
  ],
  Radio: [
    "RJ Mention",
    "FCT Spot",
    "Show Sponsorship",
    "Contests & Activations",
    "Custom Format",
  ],
  Television: [
    "FCT Spot",
    "Aston Band / L-Band",
    "Show Integration",
    "News Ticker / Scroll",
    "Custom Format",
  ],
  Cinema: [
    "On-Screen Slide",
    "Audio-Visual Commercial",
    "Foyer & Standee Branding",
    "Seat Back / Ticket Branding",
    "Custom Format",
  ],
  Transit: [
    "Airport Terminal Digital",
    "In-Flight Media",
    "Metro Station & Train Wrap",
    "Railway Station Branding",
    "Cab & Fleet Branding",
    "Custom Format",
  ],
  "Event or Venue": [
    "Mall Activation",
    "Corporate Park Pop-up",
    "Festival / Expo Sponsorship",
    "Sports Stadium Branding",
    "Custom Format",
  ],
  "Influencer-Creator": [
    "Instagram Reels / Carousel",
    "YouTube Dedicated Integration",
    "LinkedIn B2B Creator",
    "Podcast Sponsorship",
    "Custom Format",
  ],
  Other: ["Custom Media Format"],
};

export const FORMAT_SUGGESTIONS_BY_CATEGORY = {
  Outdoor: [
    "Billboard",
    "Hoarding",
    "Unipole",
    "Digital LED Wall",
    "Backlit Gantry",
    "Bus Shelter",
    "Metro Pillar",
    "Building Wrap",
    "Kiosk",
    "Cab Wrap",
  ],
  Print: [
    "Front Page Jacket",
    "Full Page",
    "Half Page",
    "Quarter Page",
    "Skybus / Ear Panel",
    "Center Spread",
    "Inside Front Cover",
  ],
  Digital: [
    "Hero Masthead",
    "300x250 MPU",
    "728x90 Leaderboard",
    "15s Pre-Roll Video",
    "CTV Pause Ad",
    "Branded Article",
  ],
  Radio: [
    "10s FCT Spot",
    "20s FCT Spot",
    "30s FCT Spot",
    "RJ Live Mention",
    "Time Check Sponsorship",
  ],
  Television: [
    "10s FCT Spot",
    "20s FCT Spot",
    "L-Band",
    "Aston Band",
    "Program Sponsorship",
  ],
  Cinema: [
    "20s On-Screen AV",
    "30s On-Screen AV",
    "Static Slide",
    "Lobby Digital Screen",
    "Kiosk / Standee",
  ],
  Transit: [
    "Arrival Digital Wall",
    "Baggage Claim Screen",
    "Metro Train Exterior Wrap",
    "Boarding Pass Branding",
    "Lounge Sponsorship",
  ],
  "Event or Venue": [
    "Atrium Activation",
    "Title Sponsorship",
    "Co-Powered Sponsorship",
    "Sampling Kiosk",
  ],
  "Influencer-Creator": [
    "Dedicated Video",
    "Reel + Story Pack",
    "Shorts / TikTok Integration",
    "Long-Term Ambassador",
  ],
  Other: ["Standard Placement", "Custom Package"],
};

export const DEFAULT_LOCATIONS = [
  "National",
  "Delhi NCR",
  "Mumbai",
  "Bengaluru",
  "Hyderabad",
  "Chennai",
  "Kolkata",
  "Pune",
  "Ahmedabad",
  "Jaipur",
];

export const DEFAULT_LANGUAGES = [
  "English",
  "Hindi",
  "Marathi",
  "Tamil",
  "Telugu",
  "Kannada",
  "Malayalam",
  "Bengali",
  "Gujarati",
  "Punjabi",
];

export const DEFAULT_AUDIENCE_SEGMENTS = [
  "Working Professionals",
  "Affluent Urban HNI",
  "Gen-Z & Students",
  "Homemakers/Parents",
  "Corporate & B2B",
  "Tier 2/3 Regional Consumers",
  "Real Estate Buyers",
  "Auto Intenders",
];

export const REACH_VERIFICATION_SOURCES = [
  "Vendor Audited",
  "Third-Party Audited",
  "Platform Analytics",
  "Internal Estimates",
  "Other",
];

export const AVAILABILITY_OPTIONS = [
  "Available Immediately",
  "Available from a Specific Date",
  "Limited Availability",
  "Fully Booked",
  "Contact for Availability",
];

export const BILLING_PERIODS = [
  "per day",
  "per week",
  "per month",
  "per campaign",
  "one-time",
];

export const CATEGORY_SPEC_FIELDS = {
  Outdoor: [
    { key: "display_dimensions", label: "Display Dimensions / Screen Size", placeholder: "40ft x 20ft Unipole / 4K LED Wall", type: "text" },
    { key: "illumination", label: "Illumination / Lighting", placeholder: "Frontlit / Backlit / DOOH Digital Loop", type: "text" },
    { key: "daily_traffic", label: "Daily Traffic / Footfall Count", placeholder: "450,000 daily commuters", type: "text" },
    { key: "min_duration", label: "Minimum Campaign Duration", placeholder: "15 Days / 1 Month", type: "text" },
  ],
  Print: [
    { key: "publication_size", label: "Publication Trim / Column Size", placeholder: "Broadsheet 33cm x 52cm", type: "text" },
    { key: "circulation", label: "Audited Circulation", placeholder: "420,000 copies", type: "text" },
    { key: "publication_frequency", label: "Publication Frequency", placeholder: "Daily / Weekly / Monthly", type: "text" },
    { key: "edition_type", label: "Edition / Supplement Type", placeholder: "Main Edition / City Supplement", type: "text" },
  ],
  Digital: [
    { key: "platform", label: "Platform / Property", placeholder: "Web Portal / Mobile App / CTV App", type: "text" },
    { key: "monthly_visitors", label: "Monthly Unique Visitors / MAU", placeholder: "2.5M Monthly Active Users", type: "text" },
    { key: "impressions", label: "Monthly Ad Impressions", placeholder: "12M Monthly Impressions", type: "text" },
    { key: "engagement_metrics", label: "Engagement / CTR Benchmark", placeholder: "Avg session 4m 20s, 0.85% CTR", type: "text" },
  ],
  Radio: [
    { key: "station_frequency", label: "Station Frequency", placeholder: "98.3 FM / 93.5 FM", type: "text" },
    { key: "coverage_area", label: "Broadcast Coverage Area", placeholder: "Mumbai MMR + Navi Mumbai", type: "text" },
    { key: "listenership", label: "Weekly Listenership", placeholder: "1.8M Weekly Listeners", type: "text" },
    { key: "spot_duration", label: "Standard Spot Duration", placeholder: "10s / 20s / 30s", type: "text" },
  ],
  Television: [
    { key: "channel_name", label: "Channel / Network Name", placeholder: "Regional News HD", type: "text" },
    { key: "programming_type", label: "Programming Genre", placeholder: "Prime Time News / Entertainment", type: "text" },
    { key: "coverage", label: "Broadcast Coverage", placeholder: "Pan-India / Maharashtra + Goa", type: "text" },
    { key: "slot_duration", label: "Ad Slot Duration", placeholder: "10s FCT / Aston Band", type: "text" },
  ],
  Cinema: [
    { key: "screen_count", label: "Number of Screens", placeholder: "24 Multiplex Screens", type: "text" },
    { key: "cinema_locations", label: "Mall / Multiplex Locations", placeholder: "South Mumbai, BKC, Andheri", type: "text" },
    { key: "footfall", label: "Monthly Cinema Footfall", placeholder: "320,000 moviegoers/month", type: "text" },
    { key: "ad_duration", label: "On-Screen Ad Duration", placeholder: "20s / 30s AV", type: "text" },
  ],
  Transit: [
    { key: "transit_hub", label: "Airport / Metro / Fleet Hub", placeholder: "Terminal 2 Arrivals / Line 3 Metro", type: "text" },
    { key: "daily_passengers", label: "Daily Passenger Footfall", placeholder: "180,000 daily passengers", type: "text" },
    { key: "display_format", label: "Media Format / Dimensions", placeholder: "Synchronized LED Totem / Train Wrap", type: "text" },
    { key: "min_duration", label: "Minimum Booking Duration", placeholder: "1 Month", type: "text" },
  ],
};

export function derivePriceBand(rawPrice, explicitBand = "") {
  const clean = typeof explicitBand === "string" ? explicitBand.trim() : "";
  if (clean) return clean;
  const n = Number(rawPrice);
  if (!Number.isFinite(n) || n <= 0) return "Price on Request";
  if (n >= 1000000) return "₹10L+";
  if (n >= 200000) return "₹2L - ₹10L";
  if (n >= 50000) return "₹50K - ₹2L";
  return "Under ₹50K";
}
