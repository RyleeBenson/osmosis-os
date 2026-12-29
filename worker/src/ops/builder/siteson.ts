// Who has website building: WEBSITE_COMPANIES, company ids or 'all'. Left out, nobody. Asked on the server wherever a website is
// planned, made, changed, put online, kept up to date or sent a question. Looking at one, downloading it and taking it off the web
// always work, so switching a company off never leaves it stuck with a site it can't take down.
export const sitesOn = (env: any, company: string) => { const on = String(env?.WEBSITE_COMPANIES ?? '').split(',').map((x: string) => x.trim()); return on.includes('all') || on.includes(company); };
/** SITE_DOMAINS, the same way: whose websites can go on their own domain. On only once our app at Cloudflare may ask for it. */
export const domainsOn = (env: any, company: string) => { const on = String(env?.SITE_DOMAINS ?? '').split(',').map((x: string) => x.trim()); return on.includes('all') || on.includes(company); };
export const SITES_OFF = 'Building and changing websites is not on for this company. You can still look at yours, download it and take it off the web.';
