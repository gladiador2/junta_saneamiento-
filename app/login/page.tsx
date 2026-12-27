import { redirect } from "next/navigation"
import { BrandMark, logoUrl } from "@/components/brand"
import { LoginForm } from "@/components/login-form"
import { getUser } from "@/lib/auth"
import { homeFor } from "@/lib/domain/labels"
import { findSettings } from "@/lib/services/settings"

export default async function LoginPage() {
  const user = await getUser()
  if (user) redirect(homeFor(user.role))
  const junta = await findSettings()
  return <main className="login-page"><section className="login-card">
    <BrandMark logo={junta && logoUrl(junta)} size={30} className="login-mark" />
    <h1>{junta?.name ?? "Junta de saneamiento"}</h1>
    <p>{junta ? "Gestión, lecturas y facturación electrónica" : "Todavía no se creó la junta en esta base. En la carpeta del programa, corré pnpm db:init y volvé a entrar."}</p>
    {junta && <LoginForm />}
  </section></main>
}
