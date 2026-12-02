// Rótulo do fuso horário no idioma de quem lê ("horário de Lisboa",
// "Lisbon time", "hora de Lisboa"), usado no aviso "Horários no seu fuso"
// (CallsSection, ProposeCallForm).
//
// CÓPIA de supabase/functions/_shared/timeZoneName.ts (o front não importa
// código das Edge Functions) — ao mudar o mapa ou a lógica aqui, mude lá também.
//
// Ordem: UTC / São Paulo (casos fixos) → mapa traduzido abaixo → nome do
// fuso pelo Intl no idioma de quem lê ("horário do Nepal") → cidade do
// identificador IANA com "_" trocado por espaço.

const INTL_LOCALE = { pt: "pt-BR", en: "en-US", es: "es" };

// =========================
// MAPA DE CIDADES [pt, en, es]
// =========================
// Fusos mais prováveis (Brasil, Américas, Europa, países lusófonos e
// hispânicos, grandes cidades). O Intl dá nomes ambíguos para vários
// deles (Nova York vira "Horário do Leste"), por isso o mapa vem primeiro.
// Em pt, nomes que pedem artigo já vêm com ele ("da Cidade do México" →
// "horário da Cidade do México", não "horário de Cidade do México").
const ZONE_CITY_NAMES = {
  // Brasil (São Paulo é caso fixo em timeZoneLabel)
  "America/Sao_Paulo": ["São Paulo", "São Paulo", "São Paulo"],
  "America/Belem": ["Belém", "Belém", "Belém"],
  "America/Fortaleza": ["Fortaleza", "Fortaleza", "Fortaleza"],
  "America/Recife": ["Recife", "Recife", "Recife"],
  "America/Bahia": ["Bahia", "Bahia", "Bahía"],
  "America/Maceio": ["Maceió", "Maceió", "Maceió"],
  "America/Araguaina": ["Araguaína", "Araguaína", "Araguaína"],
  "America/Santarem": ["Santarém", "Santarém", "Santarém"],
  "America/Manaus": ["Manaus", "Manaus", "Manaos"],
  "America/Cuiaba": ["Cuiabá", "Cuiabá", "Cuiabá"],
  "America/Campo_Grande": ["Campo Grande", "Campo Grande", "Campo Grande"],
  "America/Porto_Velho": ["Porto Velho", "Porto Velho", "Porto Velho"],
  "America/Boa_Vista": ["Boa Vista", "Boa Vista", "Boa Vista"],
  "America/Rio_Branco": ["Rio Branco", "Rio Branco", "Rio Branco"],
  "America/Noronha": ["Fernando de Noronha", "Fernando de Noronha", "Fernando de Noronha"],

  // América do Norte
  "America/New_York": ["Nova York", "New York", "Nueva York"],
  "America/Chicago": ["Chicago", "Chicago", "Chicago"],
  "America/Denver": ["Denver", "Denver", "Denver"],
  "America/Phoenix": ["Phoenix", "Phoenix", "Phoenix"],
  "America/Los_Angeles": ["Los Angeles", "Los Angeles", "Los Ángeles"],
  "America/Anchorage": ["Anchorage", "Anchorage", "Anchorage"],
  "Pacific/Honolulu": ["Honolulu", "Honolulu", "Honolulu"],
  "America/Toronto": ["Toronto", "Toronto", "Toronto"],
  "America/Vancouver": ["Vancouver", "Vancouver", "Vancouver"],
  "America/Halifax": ["Halifax", "Halifax", "Halifax"],
  "America/Mexico_City": ["da Cidade do México", "Mexico City", "Ciudad de México"],
  "America/Cancun": ["Cancún", "Cancún", "Cancún"],
  "America/Monterrey": ["Monterrey", "Monterrey", "Monterrey"],
  "America/Tijuana": ["Tijuana", "Tijuana", "Tijuana"],

  // América Central e Caribe
  "America/Guatemala": ["da Cidade da Guatemala", "Guatemala City", "Ciudad de Guatemala"],
  "America/El_Salvador": ["San Salvador", "San Salvador", "San Salvador"],
  "America/Tegucigalpa": ["Tegucigalpa", "Tegucigalpa", "Tegucigalpa"],
  "America/Managua": ["Manágua", "Managua", "Managua"],
  "America/Costa_Rica": ["San José", "San José", "San José"],
  "America/Panama": ["da Cidade do Panamá", "Panama City", "Ciudad de Panamá"],
  "America/Havana": ["Havana", "Havana", "La Habana"],
  "America/Santo_Domingo": ["Santo Domingo", "Santo Domingo", "Santo Domingo"],
  "America/Puerto_Rico": ["San Juan", "San Juan", "San Juan"],

  // América do Sul
  "America/Bogota": ["Bogotá", "Bogotá", "Bogotá"],
  "America/Caracas": ["Caracas", "Caracas", "Caracas"],
  "America/Lima": ["Lima", "Lima", "Lima"],
  "America/Guayaquil": ["Guayaquil", "Guayaquil", "Guayaquil"],
  "America/La_Paz": ["La Paz", "La Paz", "La Paz"],
  "America/Santiago": ["Santiago", "Santiago", "Santiago"],
  "America/Argentina/Buenos_Aires": ["Buenos Aires", "Buenos Aires", "Buenos Aires"],
  "America/Buenos_Aires": ["Buenos Aires", "Buenos Aires", "Buenos Aires"],
  "America/Montevideo": ["Montevidéu", "Montevideo", "Montevideo"],
  "America/Asuncion": ["Assunção", "Asunción", "Asunción"],

  // Europa
  "Europe/Lisbon": ["Lisboa", "Lisbon", "Lisboa"],
  "Atlantic/Azores": ["dos Açores", "Azores", "Azores"],
  "Atlantic/Madeira": ["Madeira", "Madeira", "Madeira"],
  "Europe/London": ["Londres", "London", "Londres"],
  "Europe/Dublin": ["Dublin", "Dublin", "Dublín"],
  "Europe/Madrid": ["Madri", "Madrid", "Madrid"],
  "Atlantic/Canary": ["das Canárias", "Canary Islands", "Canarias"],
  "Europe/Paris": ["Paris", "Paris", "París"],
  "Europe/Brussels": ["Bruxelas", "Brussels", "Bruselas"],
  "Europe/Amsterdam": ["Amsterdã", "Amsterdam", "Ámsterdam"],
  "Europe/Berlin": ["Berlim", "Berlin", "Berlín"],
  "Europe/Zurich": ["Zurique", "Zurich", "Zúrich"],
  "Europe/Vienna": ["Viena", "Vienna", "Viena"],
  "Europe/Rome": ["Roma", "Rome", "Roma"],
  "Europe/Copenhagen": ["Copenhague", "Copenhagen", "Copenhague"],
  "Europe/Stockholm": ["Estocolmo", "Stockholm", "Estocolmo"],
  "Europe/Oslo": ["Oslo", "Oslo", "Oslo"],
  "Europe/Helsinki": ["Helsinque", "Helsinki", "Helsinki"],
  "Europe/Warsaw": ["Varsóvia", "Warsaw", "Varsovia"],
  "Europe/Prague": ["Praga", "Prague", "Praga"],
  "Europe/Budapest": ["Budapeste", "Budapest", "Budapest"],
  "Europe/Athens": ["Atenas", "Athens", "Atenas"],
  "Europe/Bucharest": ["Bucareste", "Bucharest", "Bucarest"],
  "Europe/Istanbul": ["Istambul", "Istanbul", "Estambul"],
  "Europe/Kiev": ["Kiev", "Kyiv", "Kiev"],
  "Europe/Kyiv": ["Kiev", "Kyiv", "Kiev"],
  "Europe/Moscow": ["Moscou", "Moscow", "Moscú"],

  // África
  "Africa/Luanda": ["Luanda", "Luanda", "Luanda"],
  "Africa/Maputo": ["Maputo", "Maputo", "Maputo"],
  "Atlantic/Cape_Verde": ["Cabo Verde", "Cape Verde", "Cabo Verde"],
  "Africa/Bissau": ["Bissau", "Bissau", "Bisáu"],
  "Africa/Sao_Tome": ["São Tomé", "São Tomé", "Santo Tomé"],
  "Africa/Malabo": ["Malabo", "Malabo", "Malabo"],
  "Africa/Casablanca": ["Casablanca", "Casablanca", "Casablanca"],
  "Africa/Cairo": ["do Cairo", "Cairo", "El Cairo"],
  "Africa/Lagos": ["Lagos", "Lagos", "Lagos"],
  "Africa/Accra": ["Acra", "Accra", "Acra"],
  "Africa/Nairobi": ["Nairóbi", "Nairobi", "Nairobi"],
  "Africa/Johannesburg": ["Joanesburgo", "Johannesburg", "Johannesburgo"],
  "Africa/Dakar": ["Dacar", "Dakar", "Dakar"],

  // Ásia e Oceania
  "Asia/Dili": ["Díli", "Dili", "Dili"],
  "Asia/Macau": ["Macau", "Macau", "Macao"],
  "Asia/Kolkata": ["Calcutá", "Kolkata", "Calcuta"],
  "Asia/Calcutta": ["Calcutá", "Kolkata", "Calcuta"],
  "Asia/Dubai": ["Dubai", "Dubai", "Dubái"],
  "Asia/Jerusalem": ["Jerusalém", "Jerusalem", "Jerusalén"],
  "Asia/Tokyo": ["Tóquio", "Tokyo", "Tokio"],
  "Asia/Seoul": ["Seul", "Seoul", "Seúl"],
  "Asia/Shanghai": ["Xangai", "Shanghai", "Shanghái"],
  "Asia/Hong_Kong": ["Hong Kong", "Hong Kong", "Hong Kong"],
  "Asia/Singapore": ["Singapura", "Singapore", "Singapur"],
  "Asia/Bangkok": ["Bangkok", "Bangkok", "Bangkok"],
  "Asia/Jakarta": ["Jacarta", "Jakarta", "Yakarta"],
  "Asia/Manila": ["Manila", "Manila", "Manila"],
  "Asia/Ho_Chi_Minh": ["Ho Chi Minh", "Ho Chi Minh City", "Ciudad Ho Chi Minh"],
  "Asia/Karachi": ["Karachi", "Karachi", "Karachi"],
  "Australia/Sydney": ["Sydney", "Sydney", "Sídney"],
  "Australia/Melbourne": ["Melbourne", "Melbourne", "Melbourne"],
  "Pacific/Auckland": ["Auckland", "Auckland", "Auckland"],
};

const LANG_INDEX = { pt: 0, en: 1, es: 2 };

// "horário de X" / "X time" / "hora de X"
const cityPhrase = (city, lang) => {
  if (lang === "pt") return /^(da|do|das|dos) /.test(city) ? `horário ${city}` : `horário de ${city}`;
  if (lang === "es") return `hora de ${city}`;
  return `${city} time`;
};

// Nome do fuso pelo próprio Intl, já como frase completa ("Horário do
// Nepal", "Nepal Time", "hora de Nepal"). Devolve null se o motor não
// suportar longGeneric ou só souber o deslocamento ("GMT+05:45").
const intlZoneName = (timeZone, lang) => {
  try {
    const name = new Intl.DateTimeFormat(INTL_LOCALE[lang], { timeZone, timeZoneName: "longGeneric" })
      .formatToParts(new Date())
      .find((part) => part.type === "timeZoneName")?.value;
    if (!name || /\d/.test(name) || /^(GMT|UTC)/.test(name)) return null;
    // pt: minúscula no começo, igual a "horário de Brasília"
    return lang === "pt" ? name.charAt(0).toLowerCase() + name.slice(1) : name;
  } catch {
    return null;
  }
};

// =========================
// RÓTULO FINAL
// =========================
// Recebe o fuso do navegador (getBrowserTimeZone, sempre válido) e o idioma
// do i18next ("pt", "pt-BR", ...); idioma fora de pt/en/es cai em en.
export const timeZoneLabel = (timeZone, locale) => {
  const base = String(locale || "").slice(0, 2);
  const lang = base === "pt" || base === "es" ? base : "en";
  if (!timeZone || timeZone === "UTC") return "UTC";
  if (lang === "pt" && timeZone === "America/Sao_Paulo") return "horário de Brasília";

  const mapped = ZONE_CITY_NAMES[timeZone];
  if (mapped) return cityPhrase(mapped[LANG_INDEX[lang]], lang);

  const intlName = intlZoneName(timeZone, lang);
  if (intlName) return intlName;

  return cityPhrase((timeZone.split("/").pop() || timeZone).replace(/_/g, " "), lang);
};
