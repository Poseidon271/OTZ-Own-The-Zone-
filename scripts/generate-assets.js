const fs = require('fs');
const path = require('path');

const newspapers = require('../src/data/newspapers.json');
const magazines = require('../src/data/magazines.json');

const coversDir = path.join(__dirname, '..', 'public', 'publications', 'covers');
const logosDir = path.join(__dirname, '..', 'public', 'publications', 'logos');

fs.mkdirSync(coversDir, { recursive: true });
fs.mkdirSync(logosDir, { recursive: true });

// Visual brand definitions
const brandConfigs = {
  // NEWSPAPERS
  'news-times-of-india': {
    primary: '#B91C1C',
    secondary: '#D97706',
    bg: '#0F172A',
    accent: '#FEF08A',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'TOI',
    tagline: "India's Leading English Broadside",
    badge: 'National Daily',
  },
  'news-the-hindu': {
    primary: '#1E3A8A',
    secondary: '#0D9488',
    bg: '#0A1628',
    accent: '#93C5FD',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'THE HINDU',
    tagline: 'India’s National Newspaper Since 1878',
    badge: 'National Daily',
  },
  'news-hindustan-times': {
    primary: '#0284C7',
    secondary: '#0369A1',
    bg: '#091E3A',
    accent: '#38BDF8',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'HT',
    tagline: 'First Voice. Last Word.',
    badge: 'National Daily',
  },
  'news-economic-times': {
    primary: '#BE123C',
    secondary: '#FB7185',
    bg: '#250812',
    accent: '#FECDD3',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'THE ECONOMIC TIMES',
    tagline: "India's Largest Financial Daily",
    badge: 'Financial Daily',
  },
  'news-mint': {
    primary: '#EA580C',
    secondary: '#475569',
    bg: '#18181B',
    accent: '#FB923C',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'mint',
    tagline: 'Think Ahead • Wall Street Journal Partner',
    badge: 'Business Daily',
  },
  'news-business-standard': {
    primary: '#881337',
    secondary: '#475569',
    bg: '#1F1218',
    accent: '#FDA4AF',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'BS',
    tagline: 'Insight Out • Financial Reporting',
    badge: 'Business Daily',
  },
  'news-indian-express': {
    primary: '#B45309',
    secondary: '#1E293B',
    bg: '#0F172A',
    accent: '#FDE68A',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'The Indian EXPRESS',
    tagline: 'Journalism of Courage',
    badge: 'National Daily',
  },
  'news-dainik-jagran': {
    primary: '#DC2626',
    secondary: '#EAB308',
    bg: '#1C1014',
    accent: '#FEF08A',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'दैनिक जागरण',
    tagline: "India's Largest Read Hindi Daily",
    badge: 'Hindi Daily',
  },
  'news-dainik-bhaskar': {
    primary: '#F97316',
    secondary: '#DC2626',
    bg: '#1C130D',
    accent: '#FFEDD5',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'दैनिक भास्कर',
    tagline: 'Zidd Karo Duniya Badlo',
    badge: 'Hindi Daily',
  },
  'news-amar-ujala': {
    primary: '#E11D48',
    secondary: '#F59E0B',
    bg: '#1C0D13',
    accent: '#FFE4E6',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'अमर उजाला',
    tagline: 'Josh Sach Ka • Leading North Daily',
    badge: 'Regional Daily',
  },
  'news-malayala-manorama': {
    primary: '#047857',
    secondary: '#D97706',
    bg: '#06281D',
    accent: '#A7F3D0',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'മലയാള മനോരമ',
    tagline: "Kerala's Most Trusted Morning Daily",
    badge: 'Malayalam Daily',
  },
  'news-daily-thanthi': {
    primary: '#B91C1C',
    secondary: '#1D4ED8',
    bg: '#180E10',
    accent: '#FECACA',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'தினத்தந்தி',
    tagline: "Tamil Nadu's Voice of the People",
    badge: 'Tamil Daily',
  },
  'news-eenadu': {
    primary: '#C2410C',
    secondary: '#CA8A04',
    bg: '#1A1108',
    accent: '#FED7AA',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'ఈనాడు',
    tagline: "Andhra & Telangana's Benchmark Daily",
    badge: 'Telugu Daily',
  },
  'news-lokmat': {
    primary: '#BE185D',
    secondary: '#D97706',
    bg: '#1F0B17',
    accent: '#FBCFE8',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'लोकमत',
    tagline: "Maharashtra's No. 1 Marathi Daily",
    badge: 'Marathi Daily',
  },
  'news-anandabazar-patrika': {
    primary: '#B91C1C',
    secondary: '#1E293B',
    bg: '#1A0E0F',
    accent: '#FCA5A5',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'আনন্দবাজার পত্রিকা',
    tagline: "Bengal's Iconic Morning Daily",
    badge: 'Bengali Daily',
  },
  'news-gujarat-samachar': {
    primary: '#C2410C',
    secondary: '#2563EB',
    bg: '#1A120B',
    accent: '#FED7AA',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'ગુજરાત સમાચાર',
    tagline: "Gujarat's Leading Newspaper",
    badge: 'Gujarati Daily',
  },
  'news-prajavani': {
    primary: '#7C3AED',
    secondary: '#D97706',
    bg: '#140D26',
    accent: '#DDD6FE',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'ಪ್ರಜಾವಾಣಿ',
    tagline: "Karnataka's Premier Kannada Daily",
    badge: 'Kannada Daily',
  },
  'news-punjab-kesari': {
    primary: '#D97706',
    secondary: '#DC2626',
    bg: '#1F1407',
    accent: '#FDE68A',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'पंजाब केसरी',
    tagline: "Punjab & Haryana's Trusted Voice",
    badge: 'Hindi Daily',
  },
  'news-deccan-chronicle': {
    primary: '#0369A1',
    secondary: '#0F766E',
    bg: '#0A1828',
    accent: '#BAE6FD',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'DECCAN CHRONICLE',
    tagline: "South India's Premier English Daily",
    badge: 'English Daily',
  },
  'news-the-telegraph': {
    primary: '#BE123C',
    secondary: '#334155',
    bg: '#1C0D14',
    accent: '#FECDD3',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'The Telegraph',
    tagline: 'Unputdownable • Eastern India',
    badge: 'English Daily',
  },
  'news-delhi-times': {
    primary: '#EC4899',
    secondary: '#8B5CF6',
    bg: '#210C1B',
    accent: '#FDF2F8',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'DELHI TIMES',
    tagline: 'Lifestyle, Entertainment & Culture',
    badge: 'Supplement',
  },
  'news-ht-brunch': {
    primary: '#F59E0B',
    secondary: '#EF4444',
    bg: '#241407',
    accent: '#FEF3C7',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'HT BRUNCH',
    tagline: 'Sunday Lifestyle & Pop Culture',
    badge: 'Supplement',
  },
  'news-et-brand-equity': {
    primary: '#F97316',
    secondary: '#881337',
    bg: '#231109',
    accent: '#FFEDD5',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'BRAND EQUITY',
    tagline: 'Marketing, Media & Brand Strategy',
    badge: 'Supplement',
  },
  'news-the-hindu-metroplus': {
    primary: '#06B6D4',
    secondary: '#1E3A8A',
    bg: '#081D26',
    accent: '#CFFAFE',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'METROPLUS',
    tagline: 'City Living, Food & Cinema',
    badge: 'Supplement',
  },
  'news-dainik-bhaskar-rasrang': {
    primary: '#E11D48',
    secondary: '#F59E0B',
    bg: '#200C14',
    accent: '#FFE4E6',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'RASRANG',
    tagline: 'Sunday Arts & Literature Review',
    badge: 'Supplement',
  },
  'news-hindustan': {
    primary: '#DC2626',
    secondary: '#D97706',
    bg: '#1B0C10',
    accent: '#FECACA',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'हिन्दुस्तान',
    tagline: 'Bharose Ka Naya Chehra',
    badge: 'Hindi Daily',
  },
  'news-navbharat-times': {
    primary: '#EA580C',
    secondary: '#1E293B',
    bg: '#1A1009',
    accent: '#FED7AA',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'NBT',
    tagline: 'Delhi & Mumbai Urban Leader',
    badge: 'Hindi Daily',
  },
  'news-rajasthan-patrika': {
    primary: '#D97706',
    secondary: '#B91C1C',
    bg: '#1E1206',
    accent: '#FDE68A',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'राजस्थान पत्रिका',
    tagline: 'Leading Hindi Daily of the West',
    badge: 'Hindi Daily',
  },
  'news-sakshi': {
    primary: '#2563EB',
    secondary: '#C2410C',
    bg: '#0A152C',
    accent: '#BFDBFE',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'సాక్షి',
    tagline: 'Truth Prevails • Andhra & Telangana',
    badge: 'Telugu Daily',
  },

  // MAGAZINES
  'mag-india-today': {
    primary: '#DC2626',
    secondary: '#1E293B',
    bg: '#FFFFFF',
    accent: '#DC2626',
    text: '#DC2626',
    darkText: '#18181B',
    font: 'serif',
    monogram: 'INDIA TODAY',
    tagline: "The Nation's Leading News Weekly",
    badge: 'News & Current Affairs',
  },
  'mag-forbes-india': {
    primary: '#18181B',
    secondary: '#D97706',
    bg: '#09090B',
    accent: '#F59E0B',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'Forbes INDIA',
    tagline: 'The Capitalist Tool • Business Benchmark',
    badge: 'Business',
  },
  'mag-vogue-india': {
    primary: '#09090B',
    secondary: '#71717A',
    bg: '#FAFAFA',
    accent: '#18181B',
    text: '#18181B',
    darkText: '#18181B',
    font: 'serif',
    monogram: 'VOGUE',
    tagline: "The World's Preeminent Fashion Title",
    badge: 'Fashion & Luxury',
  },
  'mag-business-today': {
    primary: '#2563EB',
    secondary: '#DC2626',
    bg: '#0F172A',
    accent: '#60A5FA',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'business today',
    tagline: "India's No. 1 Business Fortnightly",
    badge: 'Business',
  },
  'mag-femina': {
    primary: '#DB2777',
    secondary: '#9333EA',
    bg: '#250B1B',
    accent: '#F472B6',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'FEMINA',
    tagline: 'For The Woman of Substance',
    badge: 'Women & Lifestyle',
  },
  'mag-elle-india': {
    primary: '#0F172A',
    secondary: '#E11D48',
    bg: '#F8FAFC',
    accent: '#0F172A',
    text: '#0F172A',
    darkText: '#0F172A',
    font: 'serif',
    monogram: 'ELLE',
    tagline: 'Style, Beauty & Contemporary Living',
    badge: 'Fashion',
  },
  'mag-outlook-india': {
    primary: '#DC2626',
    secondary: '#475569',
    bg: '#1A0E11',
    accent: '#F87171',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'OUTLOOK',
    tagline: 'Independent Investigative Journalism',
    badge: 'News',
  },
  'mag-the-week': {
    primary: '#B91C1C',
    secondary: '#1E3A8A',
    bg: '#180D11',
    accent: '#FCA5A5',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'THE WEEK',
    tagline: 'Journalism with a Conscience',
    badge: 'News',
  },
  'mag-readers-digest': {
    primary: '#1D4ED8',
    secondary: '#DC2626',
    bg: '#0C1B3B',
    accent: '#93C5FD',
    text: '#FFFFFF',
    font: 'serif',
    monogram: "Reader's Digest",
    tagline: 'Inspiring Lives • Enriching Minds',
    badge: 'General Interest',
  },
  'mag-gq-india': {
    primary: '#18181B',
    secondary: '#EA580C',
    bg: '#0D0D11',
    accent: '#FB923C',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'GQ INDIA',
    tagline: "Gentlemen's Quarterly Style & Culture",
    badge: "Men's Lifestyle",
  },
  'mag-filmfare': {
    primary: '#BE123C',
    secondary: '#EAB308',
    bg: '#240814',
    accent: '#FDA4AF',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'FILMFARE',
    tagline: 'The Definitive Voice of Indian Cinema',
    badge: 'Entertainment',
  },
  'mag-digit': {
    primary: '#06B6D4',
    secondary: '#3B82F6',
    bg: '#081D26',
    accent: '#67E8F9',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'DIGIT',
    tagline: 'Your Technology Navigator',
    badge: 'Technology',
  },
  'mag-pcquest': {
    primary: '#2563EB',
    secondary: '#059669',
    bg: '#0A1730',
    accent: '#93C5FD',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'PCQUEST',
    tagline: 'Enterprise IT Architecture & Strategy',
    badge: 'IT & Enterprise',
  },
  'mag-ijmr': {
    primary: '#0D9488',
    secondary: '#1E3A8A',
    bg: '#062420',
    accent: '#5EEAD4',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'IJMR',
    tagline: 'Indian Journal of Medical Research (ICMR)',
    badge: 'Medical Journal',
  },
  'mag-express-healthcare': {
    primary: '#0284C7',
    secondary: '#10B981',
    bg: '#082132',
    accent: '#7DD3FC',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'EXPRESS HEALTHCARE',
    tagline: 'Management & Hospital Infrastructure',
    badge: 'Healthcare',
  },
  'mag-outlook-traveller': {
    primary: '#D97706',
    secondary: '#0284C7',
    bg: '#241707',
    accent: '#FDE68A',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'OUTLOOK TRAVELLER',
    tagline: 'Journeys • Destinations • Experiences',
    badge: 'Travel',
  },
  'mag-autocar-india': {
    primary: '#DC2626',
    secondary: '#18181B',
    bg: '#1C0D0E',
    accent: '#FCA5A5',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'AUTOCAR',
    tagline: "India's Leading Automotive Monthly",
    badge: 'Automobile',
  },
  'mag-sportstar': {
    primary: '#059669',
    secondary: '#F59E0B',
    bg: '#06261A',
    accent: '#6EE7B7',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'SPORTSTAR',
    tagline: 'The Spirit of Champions',
    badge: 'Sports',
  },
  'mag-competition-success-review': {
    primary: '#1E40AF',
    secondary: '#D97706',
    bg: '#0D1A3B',
    accent: '#93C5FD',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'CSR',
    tagline: 'Competition Success Review • Career Leader',
    badge: 'Education',
  },
  'mag-education-world': {
    primary: '#0891B2',
    secondary: '#EA580C',
    bg: '#08232B',
    accent: '#67E8F9',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'EDUCATION WORLD',
    tagline: 'The Human Development Magazine',
    badge: 'Education',
  },
  'mag-grihshobha': {
    primary: '#BE185D',
    secondary: '#D97706',
    bg: '#210B18',
    accent: '#FBCFE8',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'गृहशोभा',
    tagline: "India's Premier Hindi Family Magazine",
    badge: "Women's Interest",
  },
  'mag-vanitha': {
    primary: '#059669',
    secondary: '#D97706',
    bg: '#062419',
    accent: '#6EE7B7',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'വനിത',
    tagline: "Kerala's No. 1 Fortnightly for Women",
    badge: "Women's Interest",
  },
  'mag-ananda-vikatan': {
    primary: '#DC2626',
    secondary: '#EAB308',
    bg: '#1C0D0F',
    accent: '#FECACA',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'ஆனந்த விகடன்',
    tagline: 'Heritage Tamil Culture & Entertainment',
    badge: 'General Interest',
  },
  'mag-swati-telugu': {
    primary: '#EA580C',
    secondary: '#CA8A04',
    bg: '#211007',
    accent: '#FED7AA',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'స్వాతి',
    tagline: 'Popular Telugu Family Weekly',
    badge: 'General Interest',
  },
  'mag-sananda': {
    primary: '#C026D3',
    secondary: '#D97706',
    bg: '#230B26',
    accent: '#F5D0FE',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'সানন্দা',
    tagline: "Bengal's Iconic Women's Lifestyle Journal",
    badge: "Women's Interest",
  },
  'mag-lokprabha': {
    primary: '#D97706',
    secondary: '#2563EB',
    bg: '#211408',
    accent: '#FDE68A',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'लोकप्रभा',
    tagline: 'Marathi News & Contemporary Affairs',
    badge: 'News',
  },
  'mag-chitralekha': {
    primary: '#B91C1C',
    secondary: '#D97706',
    bg: '#1C0E10',
    accent: '#FECACA',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'ચિત્રલેખા',
    tagline: "Gujarat's Favorite Family Newsweekly",
    badge: 'General Interest',
  },
  'mag-taranga': {
    primary: '#7C3AED',
    secondary: '#D97706',
    bg: '#170E2B',
    accent: '#DDD6FE',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'ತರಂಗ',
    tagline: 'Karnataka Leading Family Weekly',
    badge: 'General Interest',
  },
  'mag-jag-bani-weekly': {
    primary: '#D97706',
    secondary: '#B91C1C',
    bg: '#211508',
    accent: '#FDE68A',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'JAG BANI',
    tagline: 'Punjabi Community & Heritage',
    badge: 'General Interest',
  },
  'mag-overdrive': {
    primary: '#EF4444',
    secondary: '#18181B',
    bg: '#1A0C0E',
    accent: '#FCA5A5',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'OVERDRIVE',
    tagline: 'Automotive Passion Unleashed',
    badge: 'Automobile',
  },
  'mag-harpers-bazaar': {
    primary: '#09090B',
    secondary: '#BE123C',
    bg: '#0C0C0E',
    accent: '#FDA4AF',
    text: '#FFFFFF',
    font: 'serif',
    monogram: "HARPER'S BAZAAR",
    tagline: 'Where Fashion Gets Personal',
    badge: 'Fashion & Luxury',
  },
  'mag-travel-plus-leisure': {
    primary: '#0284C7',
    secondary: '#0D9488',
    bg: '#071F2C',
    accent: '#7DD3FC',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'TRAVEL + LEISURE',
    tagline: 'World’s Leading Travel Media Brand',
    badge: 'Travel',
  },
  'mag-stardust': {
    primary: '#BE185D',
    secondary: '#EAB308',
    bg: '#250A19',
    accent: '#FBCFE8',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'STARDUST',
    tagline: 'Bollywood Glitz, Glamour & Stars',
    badge: 'Entertainment',
  },
  'mag-asian-hospital-healthcare': {
    primary: '#0D9488',
    secondary: '#2563EB',
    bg: '#062420',
    accent: '#5EEAD4',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'ASIAN HOSPITAL',
    tagline: 'Healthcare Management & Clinical Excellence',
    badge: 'Healthcare',
  },
  'mag-financial-express-annual': {
    primary: '#B45309',
    secondary: '#BE123C',
    bg: '#21130A',
    accent: '#FDE68A',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'FE BEST BANKS',
    tagline: 'Annual Banking Benchmark & Survey',
    badge: 'Banking & Finance',
  },
  'mag-architecture-plus-design': {
    primary: '#18181B',
    secondary: '#CA8A04',
    bg: '#111116',
    accent: '#FACC15',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'A + D',
    tagline: 'Architecture & Design Journal of India',
    badge: 'Architecture',
  },
  'mag-the-hindu-daily-magazine': {
    primary: '#1E3A8A',
    secondary: '#D97706',
    bg: '#0B1936',
    accent: '#93C5FD',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'THE HINDU SUNDAY',
    tagline: 'Literature, Society & Critical Thought',
    badge: 'Literary Review',
  },
  'mag-cosmopolitan': {
    primary: '#EC4899',
    secondary: '#8B5CF6',
    bg: '#24091A',
    accent: '#F472B6',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: 'COSMOPOLITAN',
    tagline: 'Fun, Fearless Female',
    badge: 'Lifestyle & Pop Culture',
  },
  'mag-fortune-india': {
    primary: '#059669',
    secondary: '#D97706',
    bg: '#06261A',
    accent: '#6EE7B7',
    text: '#FFFFFF',
    font: 'serif',
    monogram: 'FORTUNE INDIA',
    tagline: 'Global Business Authority',
    badge: 'Business',
  },
};

// Generate SVG for a Logo (200x200)
function generateLogoSvg(item, config) {
  const c = config || {
    primary: '#FF5A1F',
    secondary: '#1E375C',
    bg: '#0F2444',
    accent: '#FF5A1F',
    text: '#FFFFFF',
    font: 'sans-serif',
    monogram: item.name.slice(0, 3).toUpperCase(),
    badge: item.category || 'Publication',
  };

  const displayName = c.monogram || item.name.slice(0, 4).toUpperCase();
  const fontSize = displayName.length > 8 ? 20 : displayName.length > 4 ? 24 : 32;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c.bg}" />
      <stop offset="100%" stop-color="#0B1E3B" />
    </linearGradient>
    <linearGradient id="accentGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${c.primary}" />
      <stop offset="100%" stop-color="${c.secondary || '#FF5A1F'}" />
    </linearGradient>
  </defs>
  <rect width="200" height="200" rx="20" fill="url(#bgGrad)" stroke="#1E375C" stroke-width="2" />
  <rect x="12" y="12" width="176" height="176" rx="14" fill="none" stroke="${c.primary}" stroke-width="1.5" stroke-opacity="0.35" />
  
  <!-- Decorative top notch / crest -->
  <circle cx="100" cy="42" r="16" fill="${c.primary}" fill-opacity="0.15" />
  <circle cx="100" cy="42" r="6" fill="${c.primary}" />
  <line x1="60" y1="42" x2="80" y2="42" stroke="${c.primary}" stroke-width="1" stroke-opacity="0.5" />
  <line x1="120" y1="42" x2="140" y2="42" stroke="${c.primary}" stroke-width="1" stroke-opacity="0.5" />

  <!-- Monogram text -->
  <text x="100" y="105" 
        text-anchor="middle" 
        dominant-baseline="central"
        font-family="${c.font === 'serif' ? 'Georgia, Cambria, serif' : 'system-ui, -apple-system, sans-serif'}" 
        font-weight="900" 
        font-size="${fontSize}" 
        fill="${c.text || '#FFFFFF'}"
        letter-spacing="1">
    ${escapeXml(displayName)}
  </text>

  <!-- Accent Divider -->
  <line x1="50" y1="135" x2="150" y2="135" stroke="url(#accentGrad)" stroke-width="2" stroke-linecap="round" />

  <!-- Category subtitle -->
  <text x="100" y="156" 
        text-anchor="middle" 
        dominant-baseline="central"
        font-family="system-ui, -apple-system, sans-serif" 
        font-weight="700" 
        font-size="10" 
        fill="#A5B5CD" 
        letter-spacing="1.5">
    ${escapeXml((c.badge || 'PRINT MEDIA').toUpperCase())}
  </text>
</svg>`;
}

// Generate SVG for a Cover Banner (800x440)
function generateCoverSvg(item, config, isNewspaper) {
  const c = config || {
    primary: '#FF5A1F',
    secondary: '#1E375C',
    bg: '#0F2444',
    accent: '#FF5A1F',
    text: '#FFFFFF',
    font: 'serif',
    monogram: item.name,
    tagline: 'Premium Print Advertising',
    badge: item.category || 'Publication',
  };

  const masthead = c.monogram || item.name;
  const mastheadFontSize = masthead.length > 20 ? 34 : masthead.length > 12 ? 44 : 54;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 440" width="800" height="440">
  <defs>
    <linearGradient id="coverBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c.bg}" />
      <stop offset="45%" stop-color="#0F2444" />
      <stop offset="100%" stop-color="#0B1E3B" />
    </linearGradient>
    <linearGradient id="headerGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${c.primary}" />
      <stop offset="100%" stop-color="${c.secondary || '#FF5A1F'}" />
    </linearGradient>
    <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1E375C" stroke-width="0.75" stroke-opacity="0.3" />
    </pattern>
    <pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="1" fill="#FFFFFF" fill-opacity="0.05" />
    </pattern>
  </defs>

  <!-- Background Base -->
  <rect width="800" height="440" fill="url(#coverBg)" />
  <rect width="800" height="440" fill="url(#grid)" />
  <rect width="800" height="440" fill="url(#dots)" />

  <!-- Top Decorative Brand Bar -->
  <rect x="0" y="0" width="800" height="8" fill="url(#headerGrad)" />

  <!-- Inner Frame with Blueprint Corners -->
  <rect x="24" y="24" width="752" height="392" rx="12" fill="none" stroke="#1E375C" stroke-width="1.5" stroke-opacity="0.6" />
  
  <!-- Subtle Watermark / Issue Stamp -->
  <g opacity="0.06">
    <circle cx="680" cy="220" r="140" fill="none" stroke="#FFFFFF" stroke-width="4" stroke-dasharray="10 8" />
    <circle cx="680" cy="220" r="110" fill="none" stroke="#FFFFFF" stroke-width="2" />
    <text x="680" y="215" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="900" font-size="22" fill="#FFFFFF" letter-spacing="4">OTZ VERIFIED</text>
    <text x="680" y="240" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="700" font-size="14" fill="#FFFFFF">PRINT AUDITED</text>
  </g>

  <!-- Top Metadata Bar -->
  <g transform="translate(48, 58)">
    <!-- Category Pill -->
    <rect x="0" y="0" width="130" height="26" rx="6" fill="#132A4F" stroke="#1E375C" stroke-width="1" />
    <text x="65" y="16" text-anchor="middle" font-family="monospace" font-size="10" font-weight="700" fill="${c.accent || '#FF5A1F'}" letter-spacing="1.5">${escapeXml((c.badge || 'PRINT').toUpperCase())}</text>

    <!-- Edition / Channel -->
    <text x="145" y="17" font-family="monospace" font-size="11" font-weight="600" fill="#677E9E">EDITION: ${escapeXml((item.frequency || (isNewspaper ? 'Daily' : 'Monthly')).toUpperCase())}</text>

    <!-- Right Side Stamp -->
    <text x="690" y="17" text-anchor="end" font-family="monospace" font-size="11" font-weight="700" fill="#FF5A1F">CIRCULATION: ${escapeXml(formatReach(item.audienceReach))}</text>
  </g>

  <!-- Central Masthead Banner -->
  <g transform="translate(48, 140)">
    <!-- Decorative Masthead Line -->
    <line x1="0" y1="0" x2="704" y2="0" stroke="${c.primary}" stroke-width="2" stroke-opacity="0.8" />
    
    <!-- Big Bold Brand Masthead -->
    <text x="352" y="75" 
          text-anchor="middle" 
          dominant-baseline="central"
          font-family="${c.font === 'serif' ? 'Georgia, Times New Roman, serif' : 'system-ui, -apple-system, sans-serif'}" 
          font-weight="900" 
          font-size="${mastheadFontSize}" 
          fill="${c.text || '#FFFFFF'}" 
          letter-spacing="${c.font === 'serif' ? '1.5' : '1'}">
      ${escapeXml(masthead)}
    </text>

    <line x1="0" y1="125" x2="704" y2="125" stroke="${c.primary}" stroke-width="1" stroke-opacity="0.5" />
  </g>

  <!-- Bottom Details & Tagline -->
  <g transform="translate(48, 305)">
    <!-- Publication Tagline -->
    <text x="0" y="24" font-family="system-ui, -apple-system, sans-serif" font-weight="600" font-size="16" fill="#FFFFFF">${escapeXml(c.tagline || item.tagline || item.name)}</text>
    <text x="0" y="48" font-family="system-ui, -apple-system, sans-serif" font-weight="400" font-size="13" fill="#A5B5CD">Coverage: ${escapeXml(typeof item.location === 'object' ? item.location.city || item.location.state : item.location || 'National')} • Languages: ${escapeXml((item.languages || []).join(', '))}</text>
    
    <!-- Starting Spend Badge -->
    <g transform="translate(520, 0)">
      <rect x="0" y="0" width="184" height="54" rx="8" fill="#132A4F" stroke="#1E375C" stroke-width="1" />
      <text x="14" y="22" font-family="monospace" font-size="9" font-weight="700" fill="#677E9E" letter-spacing="1">MINIMUM SPEND</text>
      <text x="14" y="42" font-family="system-ui, -apple-system, sans-serif" font-weight="900" font-size="18" fill="#FF5A1F">₹${Number(item.minimumSpend || 50000).toLocaleString('en-IN')}</text>
    </g>
  </g>

  <!-- Newspaper / Magazine Column Texture Stripes -->
  <g opacity="0.08" stroke="#FFFFFF" stroke-width="1">
    <line x1="280" y1="365" x2="280" y2="400" />
    <line x1="510" y1="365" x2="510" y2="400" />
  </g>
</svg>`;
}

function escapeXml(unsafe) {
  if (!unsafe) return '';
  return String(unsafe).replace(/[<>&'"]/g, c => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '\'': return '&apos;';
      case '"': return '&quot;';
    }
  });
}

function formatReach(reach) {
  if (!reach) return 'AUDITED';
  if (reach >= 1000000) return (reach / 1000000).toFixed(1) + 'M READERS';
  if (reach >= 1000) return (reach / 1000).toFixed(0) + 'K READERS';
  return reach + ' READERS';
}

// Generate all files
console.log('Generating Newspaper Assets...');
newspapers.forEach(item => {
  const config = brandConfigs[item.id];
  const logoSvg = generateLogoSvg(item, config);
  const coverSvg = generateCoverSvg(item, config, true);

  fs.writeFileSync(path.join(logosDir, `${item.id}.svg`), logoSvg);
  fs.writeFileSync(path.join(coversDir, `${item.id}.svg`), coverSvg);

  item.logo = `/publications/logos/${item.id}.svg`;
  item.coverImage = `/publications/covers/${item.id}.svg`;
});

console.log('Generating Magazine Assets...');
magazines.forEach(item => {
  const config = brandConfigs[item.id];
  const logoSvg = generateLogoSvg(item, config);
  const coverSvg = generateCoverSvg(item, config, false);

  fs.writeFileSync(path.join(logosDir, `${item.id}.svg`), logoSvg);
  fs.writeFileSync(path.join(coversDir, `${item.id}.svg`), coverSvg);

  item.logo = `/publications/logos/${item.id}.svg`;
  item.coverImage = `/publications/covers/${item.id}.svg`;
});

// Update the datasets
fs.writeFileSync(
  path.join(__dirname, '..', 'src', 'data', 'newspapers.json'),
  JSON.stringify(newspapers, null, 2)
);
fs.writeFileSync(
  path.join(__dirname, '..', 'src', 'data', 'magazines.json'),
  JSON.stringify(magazines, null, 2)
);

console.log(`Successfully generated assets and updated datasets for ${newspapers.length} newspapers and ${magazines.length} magazines!`);

