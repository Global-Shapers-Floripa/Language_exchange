/// <reference no-default-lib="true"/>
/// <reference lib="deno.ns" />

// Remetente genérico de e-mails (Resend). Só aceita chamadas INTERNAS: das
// outras Edge Functions (notify-*, admin-delete-user), que mandam
// "Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>". O site nunca chama
// esta função direto — antes chamava, e como ela aceita qualquer
// destinatário e qualquer link, qualquer pessoa podia mandar e-mail com o
// nosso domínio para qualquer endereço. Quem chama é que confere se o
// aviso faz sentido e tira destinatário/nomes/link do banco.
//
// verify_jwt continua false (config.toml): se a chave do projeto estiver no
// formato novo (sb_secret_...), ela não é um JWT e a gateway recusaria.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const jsonResponse = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

// =========================
// SÓ CHAMADAS INTERNAS
// =========================
// Compara o header com "Bearer <service role>" em tempo constante: os dois
// lados viram SHA-256 (sempre 32 bytes) e todos os bytes são comparados,
// sem parar no primeiro diferente — assim o tempo de resposta não revela
// quanto da chave alguém acertou.
const sha256 = async (value: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));

const isInternalCall = async (req: Request) => {
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!serviceRoleKey) return false;

  const [received, expected] = await Promise.all([
    sha256(req.headers.get("Authorization") ?? ""),
    sha256(`Bearer ${serviceRoleKey}`),
  ]);

  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= received[i] ^ expected[i];
  }
  return diff === 0;
};

const FROM_ADDRESS =
  "Language Exchange <naoresponda@languageexchange.globalshapersflorianopolis.com.br>";
const LOGO_URL =
  "https://ndiadfadpicgppzvlynk.supabase.co/storage/v1/object/public/email-assets/logo.png";

// =========================
// PALETA / LAYOUT BASE
// =========================
const COLORS = {
  bgDark: "#0B0829",
  orange: "#FF8400",
  blue: "#8FA0D8",
  cream: "#F9DFC6",
};

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// =========================
// IDIOMA
// =========================
// Espelha SUPPORTED_LANGUAGES de src/i18n/index.js e o CHECK constraint de
// profiles.preferred_language (migration 20260714120000) — os três lugares
// precisam ser atualizados juntos se um novo idioma for suportado no futuro.
type Lang = "pt" | "en" | "es";
const DEFAULT_LANG: Lang = "en";
const LANG_HTML_ATTR: Record<Lang, string> = {
  pt: "pt-BR",
  en: "en",
  es: "es",
};

// Callers passam profiles.preferred_language como veio do banco — se vier
// ausente ou um valor fora dos 3 suportados (ex: chamador antigo que ainda
// não foi atualizado), cai no default 'en'.
const resolveLang = (lang: unknown): Lang =>
  lang === "pt" || lang === "en" || lang === "es" ? lang : DEFAULT_LANG;

// Layout compartilhado pelos templates: header escuro com logo, corpo claro,
// rodapé escuro. `ctaText`/`ctaUrl` são opcionais — sem eles, o botão
// simplesmente não é renderizado (caso do template 'user_deleted').
// `secondaryCtaText`/`secondaryCtaUrl` (opcionais) viram um segundo botão,
// contornado, logo abaixo do principal (ex: "Entrar na call").
const renderEmailShell = ({
  bodyHtml,
  ctaText,
  ctaUrl,
  secondaryCtaText,
  secondaryCtaUrl,
  lang,
}: {
  bodyHtml: string;
  ctaText?: string;
  ctaUrl?: string;
  secondaryCtaText?: string;
  secondaryCtaUrl?: string;
  lang: Lang;
}) => `
<!DOCTYPE html>
<html lang="${LANG_HTML_ATTR[lang]}">
  <body style="margin:0; padding:0; background-color:${COLORS.cream}; font-family: Arial, Helvetica, sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:${COLORS.cream};">
      <tr>
        <td align="center" style="padding: 32px 16px;">
          <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px; width:100%; background-color:#ffffff; border-radius:12px; overflow:hidden;">
            <tr>
              <td align="center" style="background-color:${COLORS.bgDark}; padding: 28px 24px;">
                <img src="${LOGO_URL}" alt="Language Exchange" width="120" style="display:block; width:120px; max-width:120px;" />
              </td>
            </tr>
            <tr>
              <td style="padding: 32px 28px; color:${COLORS.bgDark}; font-size:15px; line-height:1.6;">
                ${bodyHtml}
                ${
                  ctaText && ctaUrl
                    ? `
                <table role="presentation" cellpadding="0" cellspacing="0" style="margin: 28px auto 8px;">
                  <tr>
                    <td align="center" style="border-radius:999px; background-color:${COLORS.orange};">
                      <a href="${ctaUrl}" target="_blank" style="display:inline-block; padding: 14px 32px; font-size:15px; font-weight:bold; color:#ffffff; text-decoration:none; border-radius:999px;">
                        ${ctaText}
                      </a>
                    </td>
                  </tr>
                </table>`
                    : ""
                }
                ${
                  secondaryCtaText && secondaryCtaUrl
                    ? `
                <table role="presentation" cellpadding="0" cellspacing="0" style="margin: 12px auto 8px;">
                  <tr>
                    <td align="center" style="border-radius:999px; border:2px solid ${COLORS.bgDark};">
                      <a href="${secondaryCtaUrl}" target="_blank" style="display:inline-block; padding: 12px 30px; font-size:15px; font-weight:bold; color:${COLORS.bgDark}; text-decoration:none; border-radius:999px;">
                        ${secondaryCtaText}
                      </a>
                    </td>
                  </tr>
                </table>`
                    : ""
                }
              </td>
            </tr>
            <tr>
              <td align="center" style="background-color:${COLORS.bgDark}; padding: 20px 24px;">
                <p style="margin:0; font-size:12px; color:${COLORS.blue};">
                  Global Shapers Florianópolis
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`;

// =========================
// TEMPLATES
// =========================
type Template =
  | "approval"
  | "connection_request"
  | "connection_accepted"
  | "user_deleted"
  | "session_public_request"
  | "session_public_decision"
  | "session_approval_reminder"
  | "call_invite"
  | "call_confirmed"
  | "call_declined"
  | "call_cancelled"
  | "admin_pending_signup";

// =========================
// CALLS (call_invites) — helpers
// =========================
// Os templates call_* são disparados pela Edge Function notify-call-invite,
// que lê horários/link do banco. Mesmo assim, como esta função ainda aceita
// chamadas de qualquer um (ver docs/ARQUITETURA.md), o link da videochamada
// é revalidado aqui: só https:// entra no e-mail.
const safeHttpsUrl = (value: string | undefined) =>
  value && /^https:\/\/[^\s"'<>]+$/.test(value) ? value : "";

// Link "Adicionar ao Google Calendar" montado aqui a partir dos dados crus
// (início em ISO + duração), em vez de aceitar uma URL pronta de quem chama.
const toCalendarStamp = (date: Date) =>
  date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

const buildGoogleCalendarUrl = ({
  title,
  startIso,
  durationMinutes,
  details,
  location,
}: {
  title: string;
  startIso: string;
  durationMinutes: number;
  details: string;
  location: string;
}) => {
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime()) || !Number.isFinite(durationMinutes)) return "";
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    dates: `${toCalendarStamp(start)}/${toCalendarStamp(end)}`,
    details,
  });
  if (location) params.set("location", location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
};

const TEMPLATES: Record<
  Template,
  (data: Record<string, string>, lang: Lang) => { subject: string; html: string }
> = {
  approval: (data, lang) => {
    const recipientName = escapeHtml(data.recipientName || "");
    const appUrl = data.appUrl || "";

    const STRINGS: Record<Lang, { subject: string; body: string; ctaText: string }> = {
      pt: {
        subject: "Seu perfil no Language Exchange foi aprovado! 🎉",
        body: `
          <p>Oi, ${recipientName}! Boas notícias: seu perfil no Language Exchange foi aprovado e você já pode começar a praticar idiomas com outros Global Shapers.</p>
          <p>Agora é só entrar na plataforma, explorar os perfis disponíveis e enviar suas primeiras solicitações de conexão.</p>
          <p>Bons papos e boas trocas! 🌍</p>
        `,
        ctaText: "Acessar plataforma",
      },
      en: {
        subject: "Your Language Exchange profile has been approved! 🎉",
        body: `
          <p>Hi, ${recipientName}! Good news: your Language Exchange profile has been approved, and you can now start practicing languages with other Global Shapers.</p>
          <p>Just log in to the platform, explore the available profiles, and send your first connection requests.</p>
          <p>Happy chats and happy exchanges! 🌍</p>
        `,
        ctaText: "Go to platform",
      },
      es: {
        subject: "¡Tu perfil en Language Exchange fue aprobado! 🎉",
        body: `
          <p>¡Hola, ${recipientName}! Buenas noticias: tu perfil en Language Exchange fue aprobado y ya puedes empezar a practicar idiomas con otros Global Shapers.</p>
          <p>Ahora solo entra a la plataforma, explora los perfiles disponibles y envía tus primeras solicitudes de conexión.</p>
          <p>¡Buenas charlas y buenos intercambios! 🌍</p>
        `,
        ctaText: "Ir a la plataforma",
      },
    };

    const t = STRINGS[lang];
    return {
      subject: t.subject,
      html: renderEmailShell({ bodyHtml: t.body, ctaText: t.ctaText, ctaUrl: appUrl, lang }),
    };
  },

  connection_request: (data, lang) => {
    const recipientName = escapeHtml(data.recipientName || "");
    const senderName = escapeHtml(data.senderName || "");
    const appUrl = data.appUrl || "";

    const STRINGS: Record<Lang, { subject: string; body: string; ctaText: string }> = {
      pt: {
        subject: "Você recebeu uma nova solicitação de conexão",
        body: `
          <p>Oi, ${recipientName}! ${senderName} quer se conectar com você no Language Exchange para praticar idiomas.</p>
          <p>Acesse a plataforma pra ver o perfil e decidir se quer aceitar.</p>
        `,
        ctaText: "Ver solicitação",
      },
      en: {
        subject: "You received a new connection request",
        body: `
          <p>Hi, ${recipientName}! ${senderName} wants to connect with you on Language Exchange to practice languages.</p>
          <p>Log in to the platform to see the profile and decide whether to accept.</p>
        `,
        ctaText: "View request",
      },
      es: {
        subject: "Recibiste una nueva solicitud de conexión",
        body: `
          <p>¡Hola, ${recipientName}! ${senderName} quiere conectarse contigo en Language Exchange para practicar idiomas.</p>
          <p>Entra a la plataforma para ver el perfil y decidir si quieres aceptar.</p>
        `,
        ctaText: "Ver solicitud",
      },
    };

    const t = STRINGS[lang];
    return {
      subject: t.subject,
      html: renderEmailShell({ bodyHtml: t.body, ctaText: t.ctaText, ctaUrl: appUrl, lang }),
    };
  },

  // Disparado pela Edge Function notify-connection-accepted. No match
  // mútuo as duas pessoas recebem; partnerName é sempre "a outra pessoa".
  connection_accepted: (data, lang) => {
    const recipientName = escapeHtml(data.recipientName || "");
    const partnerName = data.partnerName || "";
    const appUrl = data.appUrl || "";

    const STRINGS: Record<Lang, { subject: string; body: string; ctaText: string }> = {
      pt: {
        subject: `Você e ${partnerName} agora estão conectados! 🎉`,
        body: `<p>Oi, ${recipientName}! A mensagem de apresentação já abriu a conversa de vocês no chat. É por lá que vocês combinam a primeira call.</p>`,
        ctaText: "Abrir conversa",
      },
      en: {
        subject: `You and ${partnerName} are now connected! 🎉`,
        body: `<p>Hi, ${recipientName}! The introduction message has started your conversation in the chat. That's where you can plan your first call.</p>`,
        ctaText: "Open conversation",
      },
      es: {
        subject: `¡Tú y ${partnerName} ya están conectados! 🎉`,
        body: `<p>¡Hola, ${recipientName}! El mensaje de presentación ya abrió su conversación en el chat. Ahí pueden combinar su primera llamada.</p>`,
        ctaText: "Abrir conversación",
      },
    };

    const t = STRINGS[lang];
    return {
      subject: t.subject,
      html: renderEmailShell({ bodyHtml: t.body, ctaText: t.ctaText, ctaUrl: appUrl, lang }),
    };
  },

  user_deleted: (_data, lang) => {
    const STRINGS: Record<Lang, { subject: string; body: string }> = {
      pt: {
        subject: "Sua conta no Language Exchange foi removida",
        body: `
          <p>Olá,</p>
          <p>Informamos que sua conta no Language Exchange foi removida por violar as diretrizes da nossa comunidade.</p>
          <p>O Language Exchange é um espaço para conexão e aprendizado, e esperamos que todas as interações sigam esse princípio.</p>
          <p>Atenciosamente,<br />Equipe Language Exchange — Global Shapers Florianópolis</p>
        `,
      },
      en: {
        subject: "Your Language Exchange account has been removed",
        body: `
          <p>Hello,</p>
          <p>We're letting you know that your Language Exchange account has been removed for violating our community guidelines.</p>
          <p>Language Exchange is a space for connection and learning, and we expect every interaction to follow that principle.</p>
          <p>Best regards,<br />Language Exchange Team — Global Shapers Florianópolis</p>
        `,
      },
      es: {
        subject: "Tu cuenta en Language Exchange fue eliminada",
        body: `
          <p>Hola,</p>
          <p>Te informamos que tu cuenta en Language Exchange fue eliminada por violar las pautas de nuestra comunidad.</p>
          <p>Language Exchange es un espacio para conectar y aprender, y esperamos que todas las interacciones sigan ese principio.</p>
          <p>Atentamente,<br />Equipo Language Exchange — Global Shapers Florianópolis</p>
        `,
      },
    };

    const t = STRINGS[lang];
    return {
      subject: t.subject,
      html: renderEmailShell({ bodyHtml: t.body, lang }),
    };
  },

  session_public_request: (data, lang) => {
    const recipientName = escapeHtml(data.recipientName || "");
    const senderName = escapeHtml(data.senderName || "");
    const appUrl = data.appUrl || "";

    const STRINGS: Record<Lang, { subject: string; body: string; ctaText: string }> = {
      pt: {
        subject: "Pedido para tornar uma sessão pública",
        body: `
          <p>Oi, ${recipientName}! ${senderName} quer tornar uma sessão de prática de vocês dois pública no Language Exchange, para aparecer no feed da comunidade.</p>
          <p>Acesse a plataforma para ver os detalhes e decidir se aprova ou recusa o pedido.</p>
        `,
        ctaText: "Ver pedido",
      },
      en: {
        subject: "Request to make a session public",
        body: `
          <p>Hi, ${recipientName}! ${senderName} wants to make one of your shared practice sessions public on Language Exchange, so it appears in the Community feed.</p>
          <p>Log in to the platform to see the details and decide whether to approve or decline the request.</p>
        `,
        ctaText: "View request",
      },
      es: {
        subject: "Solicitud para hacer pública una sesión",
        body: `
          <p>¡Hola, ${recipientName}! ${senderName} quiere hacer pública una sesión de práctica de ustedes dos en Language Exchange, para que aparezca en el feed de la Comunidad.</p>
          <p>Entra a la plataforma para ver los detalles y decidir si apruebas o rechazas la solicitud.</p>
        `,
        ctaText: "Ver solicitud",
      },
    };

    const t = STRINGS[lang];
    return {
      subject: t.subject,
      html: renderEmailShell({ bodyHtml: t.body, ctaText: t.ctaText, ctaUrl: appUrl, lang }),
    };
  },

  session_public_decision: (data, lang) => {
    const recipientName = escapeHtml(data.recipientName || "");
    const partnerName = escapeHtml(data.partnerName || "");
    const appUrl = data.appUrl || "";
    const approved = data.decision === "aprovada";

    const STRINGS: Record<
      Lang,
      { subjectApproved: string; subjectDeclined: string; bodyApproved: string; bodyDeclined: string; ctaText: string }
    > = {
      pt: {
        subjectApproved: "Sua sessão foi aprovada e já está pública",
        subjectDeclined: "Seu pedido de sessão pública foi recusado",
        bodyApproved: `
          <p>Oi, ${recipientName}! ${partnerName} aprovou o pedido para tornar pública a sessão de prática de vocês dois.</p>
          <p>Ela já está visível no feed da Comunidade do Language Exchange.</p>
        `,
        bodyDeclined: `
          <p>Oi, ${recipientName}! ${partnerName} optou por manter privada a sessão de prática de vocês dois.</p>
          <p>Ela continua registrada normalmente na sua lista de sessões, só não vai aparecer no feed da Comunidade.</p>
        `,
        ctaText: "Ver minhas sessões",
      },
      en: {
        subjectApproved: "Your session was approved and is now public",
        subjectDeclined: "Your public session request was declined",
        bodyApproved: `
          <p>Hi, ${recipientName}! ${partnerName} approved the request to make your shared practice session public.</p>
          <p>It's now visible in the Language Exchange Community feed.</p>
        `,
        bodyDeclined: `
          <p>Hi, ${recipientName}! ${partnerName} chose to keep your shared practice session private.</p>
          <p>It's still recorded normally in your sessions list — it just won't appear in the Community feed.</p>
        `,
        ctaText: "View my sessions",
      },
      es: {
        subjectApproved: "Tu sesión fue aprobada y ya está pública",
        subjectDeclined: "Tu solicitud de sesión pública fue rechazada",
        bodyApproved: `
          <p>¡Hola, ${recipientName}! ${partnerName} aprobó la solicitud para hacer pública la sesión de práctica de ustedes dos.</p>
          <p>Ya está visible en el feed de la Comunidad de Language Exchange.</p>
        `,
        bodyDeclined: `
          <p>¡Hola, ${recipientName}! ${partnerName} optó por mantener privada la sesión de práctica de ustedes dos.</p>
          <p>Sigue registrada normalmente en tu lista de sesiones, solo que no aparecerá en el feed de la Comunidad.</p>
        `,
        ctaText: "Ver mis sesiones",
      },
    };

    const t = STRINGS[lang];
    return {
      subject: approved ? t.subjectApproved : t.subjectDeclined,
      html: renderEmailShell({
        bodyHtml: approved ? t.bodyApproved : t.bodyDeclined,
        ctaText: t.ctaText,
        ctaUrl: appUrl,
        lang,
      }),
    };
  },

  // Aviso para os ADMINS: alguém confirmou o e-mail e está esperando
  // aprovação. Disparado pela notify-admins-pending-signup (trigger no
  // banco). O hub é opcional; sem ele, some o parêntese.
  admin_pending_signup: (data, lang) => {
    const pendingName = escapeHtml(data.pendingName || "");
    const hub = escapeHtml(data.pendingHub || "");
    const who = hub ? `${pendingName} (${hub})` : pendingName;
    const appUrl = data.appUrl || "";

    const STRINGS: Record<Lang, { subject: string; body: string; ctaText: string }> = {
      pt: {
        subject: "Novo cadastro aguardando aprovação",
        body: `<p>${who} confirmou o e-mail e está aguardando aprovação. Acesse o painel Admin pelo computador para revisar.</p>`,
        ctaText: "Abrir o Admin",
      },
      en: {
        subject: "New sign-up waiting for approval",
        body: `<p>${who} confirmed their email and is waiting for approval. Open the Admin panel on a computer to review.</p>`,
        ctaText: "Open Admin",
      },
      es: {
        subject: "Nuevo registro esperando aprobación",
        body: `<p>${who} confirmó su correo y está esperando aprobación. Abre el panel de Admin desde la computadora para revisarlo.</p>`,
        ctaText: "Abrir Admin",
      },
    };

    const t = STRINGS[lang];
    return {
      subject: t.subject,
      html: renderEmailShell({ bodyHtml: t.body, ctaText: t.ctaText, ctaUrl: appUrl, lang }),
    };
  },

  // Lembrete disparado pelo Admin (notify-session-public, evento
  // approval_reminder): um e-mail por pessoa, com a quantidade de sessões
  // esperando a aprovação dela. Com 1 sessão cita quem registrou.
  session_approval_reminder: (data, lang) => {
    const recipientName = escapeHtml(data.recipientName || "");
    const senderName = escapeHtml(data.senderName || "");
    const count = Math.max(1, Number(data.count) || 1);
    const appUrl = data.appUrl || "";

    const STRINGS: Record<
      Lang,
      { subject: string; bodyOne: string; bodyMany: string; ctaText: string }
    > = {
      pt: {
        subject: "Uma sessão está esperando sua aprovação",
        bodyOne: `<p>Oi, ${recipientName}! ${senderName} registrou uma sessão com você e ela está esperando sua aprovação para aparecer na Comunidade.</p>`,
        bodyMany: `<p>Oi, ${recipientName}! Você tem ${count} sessões esperando sua aprovação para aparecer na Comunidade.</p>`,
        ctaText: "Ver minhas sessões",
      },
      en: {
        subject: "A session is waiting for your approval",
        bodyOne: `<p>Hi, ${recipientName}! ${senderName} logged a session with you and it's waiting for your approval to appear in the Community.</p>`,
        bodyMany: `<p>Hi, ${recipientName}! You have ${count} sessions waiting for your approval to appear in the Community.</p>`,
        ctaText: "View my sessions",
      },
      es: {
        subject: "Una sesión está esperando tu aprobación",
        bodyOne: `<p>¡Hola, ${recipientName}! ${senderName} registró una sesión contigo y está esperando tu aprobación para aparecer en la Comunidad.</p>`,
        bodyMany: `<p>¡Hola, ${recipientName}! Tienes ${count} sesiones esperando tu aprobación para aparecer en la Comunidad.</p>`,
        ctaText: "Ver mis sesiones",
      },
    };

    const t = STRINGS[lang];
    return {
      subject: t.subject,
      html: renderEmailShell({
        bodyHtml: count > 1 ? t.bodyMany : t.bodyOne,
        ctaText: t.ctaText,
        ctaUrl: appUrl,
        lang,
      }),
    };
  },

  call_invite: (data, lang) => {
    const recipientName = escapeHtml(data.recipientName || "");
    const partnerName = escapeHtml(data.partnerName || "");
    const appUrl = data.appUrl || "";
    const optionsHtml = (data.options || "")
      .split("\n")
      .filter(Boolean)
      .map((option) => `<li style="margin-bottom:6px;">${escapeHtml(option)}</li>`)
      .join("");

    const FALLBACK_LANGUAGES: Record<Lang, string> = { pt: "idiomas", en: "language", es: "idiomas" };
    const languages = escapeHtml(data.languages || FALLBACK_LANGUAGES[lang]);

    // Assunto e corpo saem sempre do mesmo bloco de idioma (o de quem recebe).
    const STRINGS: Record<Lang, { subject: string; body: string; ctaText: string }> = {
      pt: {
        subject: `${data.partnerName || ""} quer marcar uma call com você`,
        body: `
          <p>Oi, ${recipientName}! ${partnerName} sugeriu alguns horários para uma call de prática de ${languages}. É só escolher um no aplicativo.</p>
        `,
        ctaText: "Escolher horário",
      },
      en: {
        subject: `${data.partnerName || ""} wants to schedule a call with you`,
        body: `
          <p>Hi, ${recipientName}! ${partnerName} suggested a few times for a ${languages} practice call. Just pick one in the app.</p>
        `,
        ctaText: "Pick a time",
      },
      es: {
        subject: `${data.partnerName || ""} quiere agendar una llamada contigo`,
        body: `
          <p>¡Hola, ${recipientName}! ${partnerName} sugirió algunos horarios para una llamada de práctica de ${languages}. Solo elige uno en la aplicación.</p>
        `,
        ctaText: "Elegir horario",
      },
    };

    const t = STRINGS[lang];
    const listHtml = optionsHtml
      ? `<ul style="padding-left:20px; margin: 16px 0;">${optionsHtml}</ul>`
      : "";
    return {
      subject: t.subject,
      html: renderEmailShell({ bodyHtml: t.body + listHtml, ctaText: t.ctaText, ctaUrl: appUrl, lang }),
    };
  },

  call_confirmed: (data, lang) => {
    const recipientName = escapeHtml(data.recipientName || "");
    const date = escapeHtml(data.date || "");
    const duration = escapeHtml(data.duration || "");
    const meetingLink = safeHttpsUrl(data.meetingLink);

    const STRINGS: Record<
      Lang,
      {
        subject: string;
        body: string;
        noLink: string;
        calendarTitle: string;
        calendarDetails: string;
        calendarCta: string;
        joinCta: string;
      }
    > = {
      pt: {
        subject: `Call confirmada com ${data.partnerName || ""}`,
        body: `<p>Oi, ${recipientName}! Está marcado: <strong>${date}</strong>, ${duration} minutos.</p>`,
        noLink: "Combinem o link pelo chat do Language Exchange.",
        calendarTitle: `Language Exchange: call com ${data.partnerName || ""}`,
        calendarDetails: "Call de prática de idiomas marcada pelo Language Exchange do Global Shapers Floripa.",
        calendarCta: "Adicionar ao Google Calendar",
        joinCta: "Entrar na call",
      },
      en: {
        subject: `Call confirmed with ${data.partnerName || ""}`,
        body: `<p>Hi, ${recipientName}! You're all set: <strong>${date}</strong>, ${duration} minutes.</p>`,
        noLink: "Agree on the call link in the Language Exchange chat.",
        calendarTitle: `Language Exchange: call with ${data.partnerName || ""}`,
        calendarDetails: "Language practice call scheduled through the Global Shapers Floripa Language Exchange.",
        calendarCta: "Add to Google Calendar",
        joinCta: "Join the call",
      },
      es: {
        subject: `Llamada confirmada con ${data.partnerName || ""}`,
        body: `<p>¡Hola, ${recipientName}! Ya está agendada: <strong>${date}</strong>, ${duration} minutos.</p>`,
        noLink: "Acuerden el enlace en el chat de Language Exchange.",
        calendarTitle: `Language Exchange: llamada con ${data.partnerName || ""}`,
        calendarDetails: "Llamada de práctica de idiomas agendada en el Language Exchange de Global Shapers Floripa.",
        calendarCta: "Añadir a Google Calendar",
        joinCta: "Unirse a la llamada",
      },
    };

    const t = STRINGS[lang];
    const languagesLine = data.languages ? ` (${data.languages})` : "";
    const calendarUrl = buildGoogleCalendarUrl({
      title: t.calendarTitle,
      startIso: data.startIso || "",
      durationMinutes: Number(data.duration),
      details: `${t.calendarDetails}${languagesLine}\n${meetingLink || t.noLink}`,
      location: meetingLink,
    });

    const bodyHtml = meetingLink ? t.body : `${t.body}<p>${escapeHtml(t.noLink)}</p>`;

    return {
      subject: t.subject,
      html: renderEmailShell({
        bodyHtml,
        ctaText: calendarUrl ? t.calendarCta : undefined,
        ctaUrl: calendarUrl || undefined,
        secondaryCtaText: meetingLink ? t.joinCta : undefined,
        secondaryCtaUrl: meetingLink || undefined,
        lang,
      }),
    };
  },

  call_declined: (data, lang) => {
    const recipientName = escapeHtml(data.recipientName || "");
    const appUrl = data.appUrl || "";

    const STRINGS: Record<Lang, { subject: string; body: string; ctaText: string }> = {
      pt: {
        subject: `${data.partnerName || ""} não conseguiu nesses horários`,
        body: `<p>Oi, ${recipientName}! Que tal propor outros horários ou combinar direto?</p>`,
        ctaText: "Abrir o app",
      },
      en: {
        subject: `${data.partnerName || ""} couldn't make those times`,
        body: `<p>Hi, ${recipientName}! Why not suggest other times or arrange it directly?</p>`,
        ctaText: "Open the app",
      },
      es: {
        subject: `${data.partnerName || ""} no pudo en esos horarios`,
        body: `<p>¡Hola, ${recipientName}! ¿Qué tal proponer otros horarios o acordarlo directamente?</p>`,
        ctaText: "Abrir la app",
      },
    };

    const t = STRINGS[lang];
    return {
      subject: t.subject,
      html: renderEmailShell({ bodyHtml: t.body, ctaText: t.ctaText, ctaUrl: appUrl, lang }),
    };
  },

  call_cancelled: (data, lang) => {
    const recipientName = escapeHtml(data.recipientName || "");
    const date = escapeHtml(data.date || "");
    const appUrl = data.appUrl || "";

    const STRINGS: Record<Lang, { subject: string; body: string; dateLine: string; ctaText: string }> = {
      pt: {
        subject: `${data.partnerName || ""} cancelou a call`,
        body: `<p>Oi, ${recipientName}! Que tal propor outro horário?</p>`,
        dateLine: `<p>Call cancelada: ${date}</p>`,
        ctaText: "Abrir o app",
      },
      en: {
        subject: `${data.partnerName || ""} cancelled the call`,
        body: `<p>Hi, ${recipientName}! How about suggesting another time?</p>`,
        dateLine: `<p>Cancelled call: ${date}</p>`,
        ctaText: "Open the app",
      },
      es: {
        subject: `${data.partnerName || ""} canceló la llamada`,
        body: `<p>¡Hola, ${recipientName}! ¿Qué tal proponer otro horario?</p>`,
        dateLine: `<p>Llamada cancelada: ${date}</p>`,
        ctaText: "Abrir la app",
      },
    };

    const t = STRINGS[lang];
    return {
      subject: t.subject,
      html: renderEmailShell({
        bodyHtml: date ? t.body + t.dateLine : t.body,
        ctaText: t.ctaText,
        ctaUrl: appUrl,
        lang,
      }),
    };
  },
};

// Domínio reservado às contas de teste do E2E (ver tests/e2e/README.md)
const TEST_EMAIL_DOMAIN = "@e2etest.local";
const isTestAddress = (address: string) =>
  address.trim().toLowerCase().endsWith(TEST_EMAIL_DOMAIN);

Deno.serve(async (req: Request) => {
  // Lida com o preflight do CORS
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (!(await isInternalCall(req))) {
    return jsonResponse({ error: "Não autorizado." }, 401);
  }

  try {
    const { template, to, data, lang } = await req.json();

    if (!template || !TEMPLATES[template as Template]) {
      return jsonResponse(
        { error: `Template inválido: ${template}` },
        400,
      );
    }

    if (!to || typeof to !== "string") {
      return jsonResponse({ error: "'to' é obrigatório (um endereço só)." }, 400);
    }

    // Contas de teste do E2E (@e2etest.local) não existem de verdade: o
    // e-mail voltaria como não entregue e prejudicaria a reputação do nosso
    // domínio no Resend. Responde como sucesso (quem chamou segue normal,
    // inclusive a de-duplicação) e só não envia.
    if (isTestAddress(to)) {
      console.log(`e-mail de teste ignorado: template=${template}`);
      return jsonResponse({ success: true, skipped: true }, 200);
    }

    const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
    if (!RESEND_API_KEY) {
      return jsonResponse(
        { error: "RESEND_API_KEY não configurada no Supabase." },
        500,
      );
    }

    const { subject, html } = TEMPLATES[template as Template](
      data || {},
      resolveLang(lang),
    );

    const resendResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: FROM_ADDRESS,
        to: [to],
        subject,
        html,
      }),
    });

    if (!resendResponse.ok) {
      const errorText = await resendResponse.text();
      return jsonResponse(
        { error: `Falha ao enviar e-mail via Resend: ${errorText}` },
        502,
      );
    }

    // Loga o id retornado pelo Resend (não vai na resposta pra quem chama) —
    // permite rastrear um envio específico depois via dashboard/API do
    // Resend, sem precisar criar uma function de diagnóstico ad hoc.
    const resendBody = await resendResponse.json();
    console.log(
      `E-mail enviado via Resend: template=${template} resend_id=${resendBody?.id}`,
    );

    return jsonResponse({ success: true }, 200);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erro desconhecido";
    return jsonResponse({ error: message }, 500);
  }
});
