// Converte o telefone salvo em profile_contacts para o formato que o
// wa.me espera (só dígitos, com DDI). O campo é texto livre no perfil
// (sem máscara nem validação) e o formulário só pede o DDD, então a regra
// aqui é conservadora: só monta o número quando o formato é inequívoco.
// Em qualquer outro caso devolve null e o botão do WhatsApp não aparece
// (o telefone continua visível com o botão de copiar).

const MIN_INTERNATIONAL_DIGITS = 8;
const MAX_INTERNATIONAL_DIGITS = 15; // limite do padrão E.164

const isValidInternational = (digits) =>
  digits.length >= MIN_INTERNATIONAL_DIGITS &&
  digits.length <= MAX_INTERNATIONAL_DIGITS;

export const toWhatsAppNumber = (rawPhone) => {
  if (!rawPhone) return null;

  const trimmed = rawPhone.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;

  // 1. Já veio com DDI explícito: "+44 7700 900123" ou "0044 7700 900123"
  if (trimmed.startsWith("+")) {
    return isValidInternational(digits) ? digits : null;
  }
  if (digits.startsWith("00")) {
    const withoutPrefix = digits.slice(2);
    return isValidInternational(withoutPrefix) ? withoutPrefix : null;
  }

  // 2. Celular brasileiro já com o 55 na frente: 55 + DDD + 9 + 8 dígitos
  if (/^55[1-9]{2}9\d{8}$/.test(digits)) return digits;

  // 3. Celular brasileiro só com DDD (o que o perfil pede), com ou sem o 0
  //    de longa distância na frente: "(48) 99999-9999" ou "048 99999-9999"
  const brMobile = digits.replace(/^0/, "");
  if (/^[1-9]{2}9\d{8}$/.test(brMobile)) return `55${brMobile}`;

  // Qualquer outro formato é ambíguo (fixo, número estrangeiro sem DDI...)
  return null;
};
