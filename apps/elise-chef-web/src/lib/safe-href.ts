const OPENS = /^(?:https?:\/\/|mailto:)/i;

export const safeHref = (href: string | undefined) => (href && OPENS.test(href) ? href : undefined);
