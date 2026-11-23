export default async (_page: any, h: any) => { await h.goto(process.env.GO ?? "/", Number(process.env.WAIT ?? 3500)) }
