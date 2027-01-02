// Whether a newer version is online. An installed app has no button for loading it again, and may sleep for weeks.

/** The name of the program that a start page loads. It changes with every version. */
export const program = (html: string) => html.match(/<script\b(?=[^>]*\btype="module")[^>]*\bsrc="([^"]+)"/)?.[1]

/** Whether the start page on the server loads another program than this one. Anything that is not our page does not count, such as the login page of a hotel. */
export const outdated = (mine: string | undefined | null, html: string) => { const now = program(html); return !!mine && !!now && html.includes('<title>Mit Bus und Tram') && now !== mine }
