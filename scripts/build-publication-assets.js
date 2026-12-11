const fs = require('fs');
const path = require('path');

const newspapers = require('../src/data/newspapers.json');
const magazines = require('../src/data/magazines.json');

const newspapersDir = path.join(__dirname, '..', 'public', 'images', 'newspapers');
const magazinesDir = path.join(__dirname, '..', 'public', 'images', 'magazines');
const logosDir = path.join(__dirname, '..', 'public', 'images', 'logos');

[newspapersDir, magazinesDir, logosDir].forEach(d => fs.mkdirSync(d, { recursive: true }));

// Slug mapping helper
function getSlug(id) {
  return id.replace(/^(news-|mag-)/, '');
}

// Brand Visual Definitions
const brandMetadata = {
  // NEWSPAPERS
  'news-times-of-india': {
    slug: 'times-of-india',
    brand: 'The Times of India',
    masthead: 'THE TIMES OF INDIA',
    sub: 'Let Truth Prevail • Established 1838',
    monogram: 'TOI',
    primary: '#B91C1C',
    accent: '#F59E0B',
    bg: '#0B1628',
    font: 'serif',
    category: 'National Daily'
  },
  'news-the-hindu': {
    slug: 'the-hindu',
    brand: 'The Hindu',
    masthead: 'THE HINDU',
    sub: "India's National Newspaper Since 1878",
    monogram: 'THE HINDU',
    primary: '#1E3A8A',
    accent: '#38BDF8',
    bg: '#0A1526',
    font: 'serif',
    category: 'National Daily'
  },
  'news-hindustan-times': {
    slug: 'hindustan-times',
    brand: 'Hindustan Times',
    masthead: 'Hindustan Times',
    sub: 'First Voice. Last Word.',
    monogram: 'HT',
    primary: '#0284C7',
    accent: '#38BDF8',
    bg: '#091E3A',
    font: 'sans-serif',
    category: 'National Daily'
  },
  'news-economic-times': {
    slug: 'the-economic-times',
    altSlugs: ['economic-times'],
    brand: 'The Economic Times',
    masthead: 'THE ECONOMIC TIMES',
    sub: "India's Premier Financial Daily",
    monogram: 'THE ECONOMIC TIMES',
    primary: '#9F1239',
    accent: '#FB7185',
    bg: '#1F0B14',
    font: 'serif',
    category: 'Financial Daily'
  },
  'news-mint': {
    slug: 'mint',
    brand: 'Mint',
    masthead: 'mint',
    sub: 'Think Ahead • WSJ Exclusive Partner',
    monogram: 'mint',
    primary: '#EA580C',
    accent: '#FB923C',
    bg: '#18181B',
    font: 'sans-serif',
    category: 'Business Daily'
  },
  'news-business-standard': {
    slug: 'business-standard',
    brand: 'Business Standard',
    masthead: 'Business Standard',
    sub: 'Insight Out • Financial Reporting',
    monogram: 'BS',
    primary: '#881337',
    accent: '#FDA4AF',
    bg: '#1A0E14',
    font: 'serif',
    category: 'Business Daily'
  },
  'news-indian-express': {
    slug: 'the-indian-express',
    altSlugs: ['indian-express'],
    brand: 'The Indian Express',
    masthead: 'The Indian EXPRESS',
    sub: 'Journalism of Courage',
    monogram: 'The Indian EXPRESS',
    primary: '#B45309',
    accent: '#FDE68A',
    bg: '#0F172A',
    font: 'serif',
    category: 'National Daily'
  },
  'news-dainik-jagran': {
    slug: 'dainik-jagran',
    brand: 'Dainik Jagran',
    masthead: 'दैनिक जागरण',
    sub: "India's Most Read Hindi Daily",
    monogram: 'दैनिक जागरण',
    primary: '#DC2626',
    accent: '#FEF08A',
    bg: '#1E0E12',
    font: 'sans-serif',
    category: 'Hindi Daily'
  },
  'news-dainik-bhaskar': {
    slug: 'dainik-bhaskar',
    brand: 'Dainik Bhaskar',
    masthead: 'दैनिक भास्कर',
    sub: 'Zidd Karo Duniya Badlo',
    monogram: 'दैनिक भास्कर',
    primary: '#F97316',
    accent: '#FFEDD5',
    bg: '#1E120A',
    font: 'sans-serif',
    category: 'Hindi Daily'
  },
  'news-amar-ujala': {
    slug: 'amar-ujala',
    brand: 'Amar Ujala',
    masthead: 'अमर उजाला',
    sub: 'Josh Sach Ka • Leading North Daily',
    monogram: 'अमर उजाला',
    primary: '#E11D48',
    accent: '#FFE4E6',
    bg: '#1E0C15',
    font: 'sans-serif',
    category: 'Regional Daily'
  },
  'news-malayala-manorama': {
    slug: 'malayala-manorama',
    brand: 'Malayala Manorama',
    masthead: 'മലയാള മനോരമ',
    sub: "Kerala's Most Trusted Morning Daily",
    monogram: 'മലയാള മനോരമ',
    primary: '#047857',
    accent: '#A7F3D0',
    bg: '#06261B',
    font: 'serif',
    category: 'Malayalam Daily'
  },
  'news-daily-thanthi': {
    slug: 'daily-thanthi',
    brand: 'Daily Thanthi',
    masthead: 'தினத்தந்தி',
    sub: "Tamil Nadu's Voice of the People",
    monogram: 'தினத்தந்தி',
    primary: '#B91C1C',
    accent: '#FECACA',
    bg: '#1C0D11',
    font: 'serif',
    category: 'Tamil Daily'
  },
  'news-eenadu': {
    slug: 'eenadu',
    brand: 'Eenadu',
    masthead: 'ఈనాడు',
    sub: 'Benchmark of Telugu Journalism',
    monogram: 'ఈనాడు',
    primary: '#C2410C',
    accent: '#FED7AA',
    bg: '#1E1007',
    font: 'serif',
    category: 'Telugu Daily'
  },
  'news-lokmat': {
    slug: 'lokmat',
    brand: 'Lokmat',
    masthead: 'लोकमत',
    sub: "Maharashtra's No. 1 Marathi Daily",
    monogram: 'लोकमत',
    primary: '#BE185D',
    accent: '#FBCFE8',
    bg: '#1E0A17',
    font: 'sans-serif',
    category: 'Marathi Daily'
  },
  'news-anandabazar-patrika': {
    slug: 'anandabazar-patrika',
    brand: 'Anandabazar Patrika',
    masthead: 'আনন্দবাজার পত্রিকা',
    sub: "Bengal's Iconic Broadside Since 1922",
    monogram: 'আনন্দবাজার পত্রিকা',
    primary: '#B91C1C',
    accent: '#FCA5A5',
    bg: '#1C0D0E',
    font: 'serif',
    category: 'Bengali Daily'
  },
  'news-gujarat-samachar': {
    slug: 'gujarat-samachar',
    brand: 'Gujarat Samachar',
    masthead: 'ગુજરાત સમાચાર',
    sub: "Gujarat's Leading Morning Daily",
    monogram: 'ગુજરાત સમાચાર',
    primary: '#C2410C',
    accent: '#FED7AA',
    bg: '#1E1107',
    font: 'serif',
    category: 'Gujarati Daily'
  },
  'news-prajavani': {
    slug: 'prajavani',
    brand: 'Prajavani',
    masthead: 'ಪ್ರಜಾವಾಣಿ',
    sub: "Karnataka's Voice of the People",
    monogram: 'ಪ್ರಜಾವಾಣಿ',
    primary: '#7C3AED',
    accent: '#DDD6FE',
    bg: '#160B29',
    font: 'sans-serif',
    category: 'Kannada Daily'
  },
  'news-punjab-kesari': {
    slug: 'punjab-kesari',
    brand: 'Punjab Kesari',
    masthead: 'पंजाब केसरी',
    sub: "Punjab & Haryana's Premier Daily",
    monogram: 'पंजाब केसरी',
    primary: '#D97706',
    accent: '#FDE68A',
    bg: '#1E1307',
    font: 'serif',
    category: 'Hindi Daily'
  },
  'news-deccan-chronicle': {
    slug: 'deccan-chronicle',
    brand: 'Deccan Chronicle',
    masthead: 'DECCAN CHRONICLE',
    sub: "South India's Premier English Daily",
    monogram: 'DECCAN CHRONICLE',
    primary: '#0369A1',
    accent: '#BAE6FD',
    bg: '#0A1828',
    font: 'serif',
    category: 'English Daily'
  },
  'news-the-telegraph': {
    slug: 'the-telegraph',
    altSlugs: ['telegraph'],
    brand: 'The Telegraph',
    masthead: 'The Telegraph',
    sub: 'Unputdownable • Eastern India',
    monogram: 'The Telegraph',
    primary: '#BE123C',
    accent: '#FECDD3',
    bg: '#1C0C14',
    font: 'serif',
    category: 'English Daily'
  },
  'news-delhi-times': {
    slug: 'delhi-times',
    brand: 'The Times of India - Delhi Times',
    masthead: 'DELHI TIMES',
    sub: 'Lifestyle, Entertainment & Culture',
    monogram: 'DELHI TIMES',
    primary: '#EC4899',
    accent: '#FDF2F8',
    bg: '#210B1B',
    font: 'sans-serif',
    category: 'Supplement'
  },
  'news-ht-brunch': {
    slug: 'ht-brunch',
    brand: 'Hindustan Times - HT Brunch',
    masthead: 'HT BRUNCH',
    sub: 'Sunday Lifestyle & Culture Digest',
    monogram: 'HT BRUNCH',
    primary: '#F59E0B',
    accent: '#FEF3C7',
    bg: '#211306',
    font: 'sans-serif',
    category: 'Supplement'
  },
  'news-et-brand-equity': {
    slug: 'et-brand-equity',
    brand: 'The Economic Times - Brand Equity',
    masthead: 'BRAND EQUITY',
    sub: 'Marketing, Media & Brand Strategy',
    monogram: 'BRAND EQUITY',
    primary: '#F97316',
    accent: '#FFEDD5',
    bg: '#211007',
    font: 'sans-serif',
    category: 'Supplement'
  },
  'news-the-hindu-metroplus': {
    slug: 'the-hindu-metroplus',
    altSlugs: ['metroplus'],
    brand: 'The Hindu - MetroPlus',
    masthead: 'METROPLUS',
    sub: 'City Living, Food & Cinema',
    monogram: 'METROPLUS',
    primary: '#06B6D4',
    accent: '#CFFAFE',
    bg: '#071D26',
    font: 'sans-serif',
    category: 'Supplement'
  },
  'news-dainik-bhaskar-rasrang': {
    slug: 'dainik-bhaskar-rasrang',
    altSlugs: ['rasrang'],
    brand: 'Dainik Bhaskar - Rasrang',
    masthead: 'RASRANG',
    sub: 'Sunday Arts & Literature Review',
    monogram: 'RASRANG',
    primary: '#E11D48',
    accent: '#FFE4E6',
    bg: '#1F0B13',
    font: 'sans-serif',
    category: 'Supplement'
  },
  'news-hindustan': {
    slug: 'hindustan',
    brand: 'Hindustan',
    masthead: 'हिन्दुस्तान',
    sub: 'Bharose Ka Naya Chehra',
    monogram: 'हिन्दुस्तान',
    primary: '#DC2626',
    accent: '#FECACA',
    bg: '#1C0D11',
    font: 'sans-serif',
    category: 'Hindi Daily'
  },
  'news-navbharat-times': {
    slug: 'navbharat-times',
    brand: 'Navbharat Times',
    masthead: 'NBT',
    sub: 'Delhi & Mumbai Urban Hindi Leader',
    monogram: 'NBT',
    primary: '#EA580C',
    accent: '#FED7AA',
    bg: '#1C0E07',
    font: 'sans-serif',
    category: 'Hindi Daily'
  },
  'news-rajasthan-patrika': {
    slug: 'rajasthan-patrika',
    brand: 'Rajasthan Patrika',
    masthead: 'राजस्थान पत्रिका',
    sub: 'Leading Daily of the West',
    monogram: 'राजस्थान पत्रिका',
    primary: '#D97706',
    accent: '#FDE68A',
    bg: '#1F1206',
    font: 'serif',
    category: 'Hindi Daily'
  },
  'news-sakshi': {
    slug: 'sakshi',
    brand: 'Sakshi',
    masthead: 'సాక్షి',
    sub: 'Truth Prevails • Andhra & Telangana',
    monogram: 'సాక్షి',
    primary: '#2563EB',
    accent: '#BFDBFE',
    bg: '#0A152C',
    font: 'serif',
    category: 'Telugu Daily'
  },

  // MAGAZINES
  'mag-india-today': {
    slug: 'india-today',
    brand: 'India Today',
    masthead: 'INDIA TODAY',
    sub: "The Nation's Leading News Weekly",
    monogram: 'INDIA TODAY',
    primary: '#DC2626',
    accent: '#EF4444',
    bg: '#1C0C10',
    font: 'serif',
    category: 'News'
  },
  'mag-forbes-india': {
    slug: 'forbes-india',
    altSlugs: ['forbes'],
    brand: 'Forbes India',
    masthead: 'Forbes INDIA',
    sub: 'The Capitalist Tool • Business Benchmark',
    monogram: 'Forbes INDIA',
    primary: '#18181B',
    accent: '#F59E0B',
    bg: '#09090B',
    font: 'serif',
    category: 'Business'
  },
  'mag-vogue-india': {
    slug: 'vogue-india',
    altSlugs: ['vogue'],
    brand: 'Vogue India',
    masthead: 'VOGUE',
    sub: "The World's Preeminent Fashion Title",
    monogram: 'VOGUE',
    primary: '#09090B',
    accent: '#F43F5E',
    bg: '#0C0A0C',
    font: 'serif',
    category: 'Fashion & Luxury'
  },
  'mag-business-today': {
    slug: 'business-today',
    brand: 'Business Today',
    masthead: 'business today',
    sub: "India's No. 1 Business Fortnightly",
    monogram: 'BT',
    primary: '#2563EB',
    accent: '#60A5FA',
    bg: '#0E172B',
    font: 'sans-serif',
    category: 'Business'
  },
  'mag-femina': {
    slug: 'femina',
    brand: 'Femina',
    masthead: 'FEMINA',
    sub: 'For The Woman of Substance',
    monogram: 'FEMINA',
    primary: '#DB2777',
    accent: '#F472B6',
    bg: '#250B1C',
    font: 'sans-serif',
    category: 'Women & Lifestyle'
  },
  'mag-elle-india': {
    slug: 'elle-india',
    altSlugs: ['elle'],
    brand: 'Elle India',
    masthead: 'ELLE',
    sub: 'Style, Beauty & Contemporary Living',
    monogram: 'ELLE',
    primary: '#0F172A',
    accent: '#E11D48',
    bg: '#0A0C14',
    font: 'serif',
    category: 'Fashion'
  },
  'mag-outlook-india': {
    slug: 'outlook-india',
    altSlugs: ['outlook'],
    brand: 'Outlook India',
    masthead: 'OUTLOOK',
    sub: 'Investigative News & Thought Leadership',
    monogram: 'OUTLOOK',
    primary: '#DC2626',
    accent: '#F87171',
    bg: '#1A0D10',
    font: 'sans-serif',
    category: 'News'
  },
  'mag-the-week': {
    slug: 'the-week',
    altSlugs: ['week'],
    brand: 'The Week',
    masthead: 'THE WEEK',
    sub: 'Journalism with a Conscience',
    monogram: 'THE WEEK',
    primary: '#B91C1C',
    accent: '#FCA5A5',
    bg: '#1A0E12',
    font: 'serif',
    category: 'News'
  },
  'mag-readers-digest': {
    slug: 'readers-digest',
    brand: "Reader's Digest India",
    masthead: "Reader's Digest",
    sub: 'Inspiring Lives • Enriching Minds',
    monogram: "Reader's Digest",
    primary: '#1D4ED8',
    accent: '#93C5FD',
    bg: '#0B1936',
    font: 'serif',
    category: 'General Interest'
  },
  'mag-gq-india': {
    slug: 'gq-india',
    altSlugs: ['go-india', 'gq'],
    brand: 'GQ India',
    masthead: 'GQ INDIA',
    sub: "Gentlemen's Quarterly Style & Culture",
    monogram: 'GQ INDIA',
    primary: '#18181B',
    accent: '#FB923C',
    bg: '#0D0D11',
    font: 'sans-serif',
    category: "Men's Lifestyle"
  },
  'mag-filmfare': {
    slug: 'filmfare',
    brand: 'Filmfare',
    masthead: 'FILMFARE',
    sub: 'The Definitive Voice of Indian Cinema',
    monogram: 'FILMFARE',
    primary: '#BE123C',
    accent: '#FDA4AF',
    bg: '#210914',
    font: 'sans-serif',
    category: 'Entertainment'
  },
  'mag-digit': {
    slug: 'digit',
    brand: 'Digit',
    masthead: 'DIGIT',
    sub: 'Your Technology Navigator',
    monogram: 'DIGIT',
    primary: '#06B6D4',
    accent: '#67E8F9',
    bg: '#081C26',
    font: 'sans-serif',
    category: 'Technology'
  },
  'mag-pcquest': {
    slug: 'pcquest',
    brand: 'PCQuest',
    masthead: 'PCQUEST',
    sub: 'Enterprise IT Architecture & Strategy',
    monogram: 'PCQUEST',
    primary: '#2563EB',
    accent: '#93C5FD',
    bg: '#0B172E',
    font: 'sans-serif',
    category: 'IT & Enterprise'
  },
  'mag-ijmr': {
    slug: 'ijmr',
    brand: 'Indian Journal of Medical Research',
    masthead: 'IJMR',
    sub: 'Indian Council of Medical Research',
    monogram: 'IJMR',
    primary: '#0D9488',
    accent: '#5EEAD4',
    bg: '#06221E',
    font: 'serif',
    category: 'Medical Journal'
  },
  'mag-express-healthcare': {
    slug: 'express-healthcare',
    brand: 'Express Healthcare',
    masthead: 'EXPRESS HEALTHCARE',
    sub: 'Hospital Management & Clinical Excellence',
    monogram: 'EXPRESS HEALTHCARE',
    primary: '#0284C7',
    accent: '#7DD3FC',
    bg: '#081F30',
    font: 'sans-serif',
    category: 'Healthcare'
  },
  'mag-outlook-traveller': {
    slug: 'outlook-traveller',
    brand: 'Outlook Traveller',
    masthead: 'OUTLOOK TRAVELLER',
    sub: 'Journeys • Destinations • Experiences',
    monogram: 'OUTLOOK TRAVELLER',
    primary: '#D97706',
    accent: '#FDE68A',
    bg: '#211506',
    font: 'sans-serif',
    category: 'Travel'
  },
  'mag-autocar-india': {
    slug: 'autocar-india',
    altSlugs: ['autocar'],
    brand: 'Autocar India',
    masthead: 'AUTOCAR',
    sub: "India's Leading Automotive Monthly",
    monogram: 'AUTOCAR',
    primary: '#DC2626',
    accent: '#FCA5A5',
    bg: '#1C0D0E',
    font: 'sans-serif',
    category: 'Automobile'
  },
  'mag-sportstar': {
    slug: 'sportstar',
    brand: 'Sportstar',
    masthead: 'SPORTSTAR',
    sub: 'The Spirit of Champions',
    monogram: 'SPORTSTAR',
    primary: '#059669',
    accent: '#6EE7B7',
    bg: '#062419',
    font: 'sans-serif',
    category: 'Sports'
  },
  'mag-competition-success-review': {
    slug: 'competition-success-review',
    altSlugs: ['csr'],
    brand: 'Competition Success Review (CSR)',
    masthead: 'CSR',
    sub: 'Competition Success Review • Career Benchmark',
    monogram: 'CSR',
    primary: '#1E40AF',
    accent: '#93C5FD',
    bg: '#0D1A3B',
    font: 'serif',
    category: 'Education'
  },
  'mag-education-world': {
    slug: 'education-world',
    brand: 'Education World',
    masthead: 'EDUCATION WORLD',
    sub: 'The Human Development Magazine',
    monogram: 'EDUCATION WORLD',
    primary: '#0891B2',
    accent: '#67E8F9',
    bg: '#08212B',
    font: 'sans-serif',
    category: 'Education'
  },
  'mag-grihshobha': {
    slug: 'grihshobha',
    brand: 'Grihshobha',
    masthead: 'गृहशोभा',
    sub: "India's Premier Hindi Family Magazine",
    monogram: 'गृहशोभा',
    primary: '#BE185D',
    accent: '#FBCFE8',
    bg: '#210A18',
    font: 'sans-serif',
    category: "Women's Interest"
  },
  'mag-vanitha': {
    slug: 'vanitha',
    brand: 'Vanitha',
    masthead: 'വനിത',
    sub: "Kerala's No. 1 Fortnightly for Women",
    monogram: 'വനിത',
    primary: '#059669',
    accent: '#6EE7B7',
    bg: '#062418',
    font: 'serif',
    category: "Women's Interest"
  },
  'mag-ananda-vikatan': {
    slug: 'ananda-vikatan',
    brand: 'Ananda Vikatan',
    masthead: 'ஆனந்த விகடன்',
    sub: 'Heritage Tamil Culture & Entertainment',
    monogram: 'ஆனந்த விகடன்',
    primary: '#DC2626',
    accent: '#FECACA',
    bg: '#1C0D0E',
    font: 'serif',
    category: 'General Interest'
  },
  'mag-swati-telugu': {
    slug: 'swati-telugu',
    altSlugs: ['swati'],
    brand: 'Swati Sapari Vara Patrika',
    masthead: 'స్వాతి',
    sub: 'Popular Telugu Family Weekly',
    monogram: 'స్వాతి',
    primary: '#EA580C',
    accent: '#FED7AA',
    bg: '#211007',
    font: 'serif',
    category: 'General Interest'
  },
  'mag-sananda': {
    slug: 'sananda',
    brand: 'Sananda',
    masthead: 'সানন্দা',
    sub: "Bengal's Iconic Women's Lifestyle Journal",
    monogram: 'সানন্দা',
    primary: '#C026D3',
    accent: '#F5D0FE',
    bg: '#230A26',
    font: 'serif',
    category: "Women's Interest"
  },
  'mag-lokprabha': {
    slug: 'lokprabha',
    brand: 'Lokprabha',
    masthead: 'लोकप्रभा',
    sub: 'Marathi News & Contemporary Affairs',
    monogram: 'लोकप्रभा',
    primary: '#D97706',
    accent: '#FDE68A',
    bg: '#1F1307',
    font: 'sans-serif',
    category: 'News'
  },
  'mag-chitralekha': {
    slug: 'chitralekha',
    brand: 'Chitralekha',
    masthead: 'ચિત્રલેખા',
    sub: "Gujarat's Favorite Family Newsweekly",
    monogram: 'ચિત્રલેખા',
    primary: '#B91C1C',
    accent: '#FECACA',
    bg: '#1C0D0F',
    font: 'serif',
    category: 'General Interest'
  },
  'mag-taranga': {
    slug: 'taranga',
    brand: 'Taranga',
    masthead: 'ತರಂಗ',
    sub: 'Karnataka Leading Family Weekly',
    monogram: 'ತರಂಗ',
    primary: '#7C3AED',
    accent: '#DDD6FE',
    bg: '#170E2B',
    font: 'sans-serif',
    category: 'General Interest'
  },
  'mag-jag-bani-weekly': {
    slug: 'jag-bani-weekly',
    altSlugs: ['jag-bani'],
    brand: 'Jag Bani Magazine',
    masthead: 'JAG BANI',
    sub: 'Punjabi Community & Heritage Weekly',
    monogram: 'JAG BANI',
    primary: '#D97706',
    accent: '#FDE68A',
    bg: '#211407',
    font: 'serif',
    category: 'General Interest'
  },
  'mag-overdrive': {
    slug: 'overdrive',
    brand: 'Overdrive',
    masthead: 'OVERDRIVE',
    sub: 'Automotive Passion Unleashed',
    monogram: 'OVERDRIVE',
    primary: '#EF4444',
    accent: '#FCA5A5',
    bg: '#1A0C0E',
    font: 'sans-serif',
    category: 'Automobile'
  },
  'mag-harpers-bazaar': {
    slug: 'harpers-bazaar',
    brand: "Harper's Bazaar India",
    masthead: "HARPER'S BAZAAR",
    sub: 'Where Fashion Gets Personal',
    monogram: "HARPER'S BAZAAR",
    primary: '#09090B',
    accent: '#FDA4AF',
    bg: '#0C0C0E',
    font: 'serif',
    category: 'Fashion & Luxury'
  },
  'mag-travel-plus-leisure': {
    slug: 'travel-plus-leisure',
    altSlugs: ['travel-leisure'],
    brand: 'Travel + Leisure India & South Asia',
    masthead: 'TRAVEL + LEISURE',
    sub: 'World’s Leading Travel Media Brand',
    monogram: 'TRAVEL + LEISURE',
    primary: '#0284C7',
    accent: '#7DD3FC',
    bg: '#071F2C',
    font: 'sans-serif',
    category: 'Travel'
  },
  'mag-stardust': {
    slug: 'stardust',
    brand: 'Stardust',
    masthead: 'STARDUST',
    sub: 'Bollywood Glitz, Glamour & Stars',
    monogram: 'STARDUST',
    primary: '#BE185D',
    accent: '#FBCFE8',
    bg: '#240A18',
    font: 'serif',
    category: 'Entertainment'
  },
  'mag-asian-hospital-healthcare': {
    slug: 'asian-hospital-healthcare',
    brand: 'Asian Hospital & Healthcare Management',
    masthead: 'ASIAN HOSPITAL',
    sub: 'Healthcare Management & Clinical Excellence',
    monogram: 'ASIAN HOSPITAL',
    primary: '#0D9488',
    accent: '#5EEAD4',
    bg: '#06221E',
    font: 'sans-serif',
    category: 'Healthcare'
  },
  'mag-financial-express-annual': {
    slug: 'financial-express-annual',
    altSlugs: ['fe-banks'],
    brand: 'Financial Express India Best Banks Annual',
    masthead: 'FE BEST BANKS',
    sub: 'Annual Banking Benchmark & Survey',
    monogram: 'FE BEST BANKS',
    primary: '#B45309',
    accent: '#FDE68A',
    bg: '#1F1209',
    font: 'serif',
    category: 'Banking & Finance'
  },
  'mag-architecture-plus-design': {
    slug: 'architecture-plus-design',
    altSlugs: ['a-d'],
    brand: 'Architecture+Design (A+D)',
    masthead: 'A + D',
    sub: 'Architecture & Design Journal of India',
    monogram: 'A + D',
    primary: '#18181B',
    accent: '#FACC15',
    bg: '#111116',
    font: 'sans-serif',
    category: 'Architecture'
  },
  'mag-the-hindu-daily-magazine': {
    slug: 'the-hindu-daily-magazine',
    altSlugs: ['the-hindu-sunday'],
    brand: 'The Hindu Sunday Magazine',
    masthead: 'THE HINDU SUNDAY',
    sub: 'Literature, Society & Critical Thought',
    monogram: 'THE HINDU SUNDAY',
    primary: '#1E3A8A',
    accent: '#93C5FD',
    bg: '#0B1936',
    font: 'serif',
    category: 'Literary Review'
  },
  'mag-cosmopolitan': {
    slug: 'cosmopolitan',
    altSlugs: ['cosmopolitan-india'],
    brand: 'Cosmopolitan India',
    masthead: 'COSMOPOLITAN',
    sub: 'Fun, Fearless Female',
    monogram: 'COSMOPOLITAN',
    primary: '#EC4899',
    accent: '#F472B6',
    bg: '#24091A',
    font: 'sans-serif',
    category: 'Lifestyle & Pop Culture'
  },
  'mag-fortune-india': {
    slug: 'fortune-india',
    altSlugs: ['fortune'],
    brand: 'Fortune India',
    masthead: 'FORTUNE INDIA',
    sub: 'Global Business Authority',
    monogram: 'FORTUNE INDIA',
    primary: '#059669',
    accent: '#6EE7B7',
    bg: '#06261A',
    font: 'serif',
    category: 'Business'
  },
};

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

// Generate Cover SVG (800x440)
function buildCoverSvg(item, meta, isNewspaper) {
  const m = meta;
  const masthead = m.masthead || item.name;
  const mastheadFontSize = masthead.length > 20 ? 32 : masthead.length > 13 ? 42 : 52;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 440" width="800" height="440">
  <defs>
    <linearGradient id="coverBgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${m.bg}" />
      <stop offset="50%" stop-color="#0F2444" />
      <stop offset="100%" stop-color="#0B1E3B" />
    </linearGradient>
    <linearGradient id="brandBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${m.primary}" />
      <stop offset="100%" stop-color="${m.accent || '#FF5A1F'}" />
    </linearGradient>
    <pattern id="gridPattern" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#1E375C" stroke-width="0.75" stroke-opacity="0.35" />
    </pattern>
  </defs>

  <!-- Deep Midnight Base -->
  <rect width="800" height="440" fill="url(#coverBgGrad)" />
  <rect width="800" height="440" fill="url(#gridPattern)" />

  <!-- Top Accent Band -->
  <rect x="0" y="0" width="800" height="7" fill="url(#brandBar)" />

  <!-- Outer Card Frame -->
  <rect x="22" y="22" width="756" height="396" rx="14" fill="none" stroke="#1E375C" stroke-width="1.5" stroke-opacity="0.7" />
  
  <!-- Subtle Audited Stamp Motif -->
  <g opacity="0.08" transform="translate(640, 160)">
    <circle cx="50" cy="50" r="85" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-dasharray="8 6" />
    <circle cx="50" cy="50" r="70" fill="none" stroke="#FFFFFF" stroke-width="1" />
    <text x="50" y="46" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="900" font-size="14" fill="#FFFFFF" letter-spacing="3">OTZ VERIFIED</text>
    <text x="50" y="64" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="700" font-size="10" fill="#FFFFFF">CIRCULATION</text>
  </g>

  <!-- Top Header Bar -->
  <g transform="translate(46, 54)">
    <!-- Category Pill -->
    <rect x="0" y="0" width="136" height="26" rx="6" fill="#132A4F" stroke="#1E375C" stroke-width="1" />
    <text x="68" y="16" text-anchor="middle" font-family="monospace" font-size="10" font-weight="700" fill="${m.accent || '#FF5A1F'}" letter-spacing="1.5">${escapeXml((m.category || item.category || 'PRINT').toUpperCase())}</text>

    <!-- Edition Metadata -->
    <text x="154" y="17" font-family="monospace" font-size="11" font-weight="600" fill="#677E9E">EDITION: ${escapeXml((item.frequency || (isNewspaper ? 'Daily' : 'Monthly')).toUpperCase())}</text>

    <!-- Right Side Audience Reach -->
    <text x="708" y="17" text-anchor="end" font-family="monospace" font-size="11" font-weight="700" fill="#FF5A1F">READERSHIP: ${escapeXml(formatReach(item.audienceReach))}</text>
  </g>

  <!-- Central Masthead Banner -->
  <g transform="translate(46, 130)">
    <line x1="0" y1="0" x2="708" y2="0" stroke="${m.primary}" stroke-width="2" stroke-opacity="0.8" />
    
    <text x="354" y="78" 
          text-anchor="middle" 
          dominant-baseline="central"
          font-family="${m.font === 'serif' ? 'Georgia, Cambria, Times New Roman, serif' : 'system-ui, -apple-system, sans-serif'}" 
          font-weight="900" 
          font-size="${mastheadFontSize}" 
          fill="#FFFFFF" 
          letter-spacing="${m.font === 'serif' ? '1.5' : '1'}">
      ${escapeXml(masthead)}
    </text>

    <line x1="0" y1="130" x2="708" y2="130" stroke="${m.primary}" stroke-width="1" stroke-opacity="0.5" />
  </g>

  <!-- Bottom Details & Spend Highlights -->
  <g transform="translate(46, 305)">
    <text x="0" y="24" font-family="system-ui, -apple-system, sans-serif" font-weight="600" font-size="16" fill="#FFFFFF">${escapeXml(m.sub || item.tagline || item.name)}</text>
    <text x="0" y="48" font-family="system-ui, -apple-system, sans-serif" font-weight="400" font-size="13" fill="#A5B5CD">Coverage: ${escapeXml(typeof item.location === 'object' ? item.location.city || item.location.state : item.location || 'National')} • Languages: ${escapeXml((item.languages || []).join(', '))}</text>
    
    <!-- Starting Spend Badge -->
    <g transform="translate(524, 0)">
      <rect x="0" y="0" width="184" height="54" rx="8" fill="#132A4F" stroke="#1E375C" stroke-width="1" />
      <text x="14" y="22" font-family="monospace" font-size="9" font-weight="700" fill="#677E9E" letter-spacing="1">STARTING SPEND</text>
      <text x="14" y="42" font-family="system-ui, -apple-system, sans-serif" font-weight="900" font-size="18" fill="#FF5A1F">₹${Number(item.minimumSpend || 50000).toLocaleString('en-IN')}</text>
    </g>
  </g>
</svg>`;
}

// Generate Logo SVG (200x200) - Clean, centered, sharp vector mark
function buildLogoSvg(item, meta) {
  const m = meta;
  const displayName = m.monogram || item.name.slice(0, 4).toUpperCase();
  const fontSize = displayName.length > 9 ? 18 : displayName.length > 5 ? 22 : 30;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
  <defs>
    <linearGradient id="logoBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${m.bg}" />
      <stop offset="100%" stop-color="#0B1E3B" />
    </linearGradient>
    <linearGradient id="logoAccent" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${m.primary}" />
      <stop offset="100%" stop-color="${m.accent || '#FF5A1F'}" />
    </linearGradient>
  </defs>

  <!-- Container Box -->
  <rect width="200" height="200" rx="20" fill="url(#logoBg)" stroke="#1E375C" stroke-width="2" />
  <rect x="10" y="10" width="180" height="180" rx="14" fill="none" stroke="${m.primary}" stroke-width="1.5" stroke-opacity="0.4" />
  
  <!-- Emblem Top Crest -->
  <circle cx="100" cy="40" r="14" fill="${m.primary}" fill-opacity="0.18" />
  <circle cx="100" cy="40" r="5" fill="${m.primary}" />
  <line x1="60" y1="40" x2="80" y2="40" stroke="${m.primary}" stroke-width="1" stroke-opacity="0.6" />
  <line x1="120" y1="40" x2="140" y2="40" stroke="${m.primary}" stroke-width="1" stroke-opacity="0.6" />

  <!-- Monogram Title -->
  <text x="100" y="104" 
        text-anchor="middle" 
        dominant-baseline="central"
        font-family="${m.font === 'serif' ? 'Georgia, Cambria, serif' : 'system-ui, -apple-system, sans-serif'}" 
        font-weight="900" 
        font-size="${fontSize}" 
        fill="#FFFFFF"
        letter-spacing="1">
    ${escapeXml(displayName)}
  </text>

  <!-- Divider Line -->
  <line x1="45" y1="134" x2="155" y2="134" stroke="url(#logoAccent)" stroke-width="2" stroke-linecap="round" />

  <!-- Subtitle Category Tag -->
  <text x="100" y="156" 
        text-anchor="middle" 
        dominant-baseline="central"
        font-family="system-ui, -apple-system, sans-serif" 
        font-weight="700" 
        font-size="9" 
        fill="#A5B5CD" 
        letter-spacing="1.5">
    ${escapeXml((m.category || 'PRINT').toUpperCase())}
  </text>
</svg>`;
}

// 1. Process Newspapers
console.log('Processing Newspapers into public/images/newspapers and public/images/logos...');
newspapers.forEach(item => {
  const meta = brandMetadata[item.id] || {
    slug: getSlug(item.id),
    brand: item.name,
    masthead: item.name,
    monogram: item.name.slice(0, 4).toUpperCase(),
    primary: '#FF5A1F',
    accent: '#FF5A1F',
    bg: '#0F2444',
    font: 'serif',
    category: item.category
  };

  const coverSvg = buildCoverSvg(item, meta, true);
  const logoSvg = buildLogoSvg(item, meta);

  const mainSlug = meta.slug;
  const coverPath = path.join(newspapersDir, `${mainSlug}.svg`);
  const logoPath = path.join(logosDir, `${mainSlug}.svg`);

  fs.writeFileSync(coverPath, coverSvg);
  fs.writeFileSync(logoPath, logoSvg);

  // Also write aliases if defined
  if (meta.altSlugs) {
    meta.altSlugs.forEach(alt => {
      fs.writeFileSync(path.join(newspapersDir, `${alt}.svg`), coverSvg);
      fs.writeFileSync(path.join(logosDir, `${alt}.svg`), logoSvg);
    });
  }

  // Also write using item.id for zero-ambiguity matching
  fs.writeFileSync(path.join(newspapersDir, `${item.id}.svg`), coverSvg);
  fs.writeFileSync(path.join(logosDir, `${item.id}.svg`), logoSvg);

  // Standardize the dataset record with all standard property names
  const localCover = `/images/newspapers/${mainSlug}.svg`;
  const localLogo = `/images/logos/${mainSlug}.svg`;

  item.coverImage = localCover;
  item.image = localCover;
  item.imageUrl = localCover;
  item.publicationImage = localCover;
  item.logo = localLogo;
  item.thumbnail = localLogo;
});

// 2. Process Magazines
console.log('Processing Magazines into public/images/magazines and public/images/logos...');
magazines.forEach(item => {
  const meta = brandMetadata[item.id] || {
    slug: getSlug(item.id),
    brand: item.name,
    masthead: item.name,
    monogram: item.name.slice(0, 4).toUpperCase(),
    primary: '#FF5A1F',
    accent: '#FF5A1F',
    bg: '#0F2444',
    font: 'serif',
    category: item.category
  };

  const coverSvg = buildCoverSvg(item, meta, false);
  const logoSvg = buildLogoSvg(item, meta);

  const mainSlug = meta.slug;
  const coverPath = path.join(magazinesDir, `${mainSlug}.svg`);
  const logoPath = path.join(logosDir, `${mainSlug}.svg`);

  fs.writeFileSync(coverPath, coverSvg);
  fs.writeFileSync(logoPath, logoSvg);

  // Also write aliases if defined
  if (meta.altSlugs) {
    meta.altSlugs.forEach(alt => {
      fs.writeFileSync(path.join(magazinesDir, `${alt}.svg`), coverSvg);
      fs.writeFileSync(path.join(logosDir, `${alt}.svg`), logoSvg);
    });
  }

  // Also write using item.id for zero-ambiguity matching
  fs.writeFileSync(path.join(magazinesDir, `${item.id}.svg`), coverSvg);
  fs.writeFileSync(path.join(logosDir, `${item.id}.svg`), logoSvg);

  // Standardize the dataset record with all standard property names
  const localCover = `/images/magazines/${mainSlug}.svg`;
  const localLogo = `/images/logos/${mainSlug}.svg`;

  item.coverImage = localCover;
  item.image = localCover;
  item.imageUrl = localCover;
  item.publicationImage = localCover;
  item.logo = localLogo;
  item.thumbnail = localLogo;
});

// Write updated JSON files
fs.writeFileSync(
  path.join(__dirname, '..', 'src', 'data', 'newspapers.json'),
  JSON.stringify(newspapers, null, 2)
);
fs.writeFileSync(
  path.join(__dirname, '..', 'src', 'data', 'magazines.json'),
  JSON.stringify(magazines, null, 2)
);

console.log('SUCCESS: All publication images and logos written to public/images/ with normalized properties!');

