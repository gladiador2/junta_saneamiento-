import { randomBytes } from "node:crypto"
import { eq } from "drizzle-orm"
import { afterEach, describe, expect, it, vi } from "vitest"
import { getDb } from "@/lib/db"
import { auditLog, settings, users } from "@/lib/db/schema"
import { ConfirmError } from "@/lib/errors"
import { changeOwnPassword, createUser, findSession, login, updateUser } from "@/lib/services/accounts"
import { listAudit } from "@/lib/services/audit"
import { getLogo, getSettings, saveSifenAccess, setLogo, sifenConfig, updateSettings } from "@/lib/services/settings"
import { createBoard } from "@/lib/services/setup"
import { seal, unseal } from "@/lib/services/vault"
import { testCertificate } from "./certificate"
import { admin, clear, setSettings, useBoard } from "./helpers"

afterEach(() => { vi.unstubAllEnvs() })
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
const image = (type: string, content: Buffer) => `data:image/${type};base64,${content.toString("base64")}`

describe("secretos guardados", () => {
  it("se abren con la misma clave y no se leen en la base", () => {
    const sealed = seal("contraseña del certificado")
    expect(sealed).not.toContain("contraseña")
    expect(seal("contraseña del certificado")).not.toBe(sealed)
    expect(unseal(sealed)).toBe("contraseña del certificado")
  })
  it("con otra clave, o tocados, no se abren y se explica qué hacer", () => {
    const sealed = seal("secreto")
    vi.stubEnv("CLAVE_SECRETOS", randomBytes(32).toString("base64"))
    expect(() => unseal(sealed)).toThrow("CLAVE_SECRETOS")
    vi.unstubAllEnvs()
    expect(() => unseal(`${sealed.slice(0, -4)}AAAA`)).toThrow("volvé a cargar")
  })
  it("sin una clave de 32 bytes no guarda nada", () => {
    for (const key of ["", "corta"]) {
      vi.stubEnv("CLAVE_SECRETOS", key)
      expect(() => seal("x")).toThrow("CLAVE_SECRETOS")
    }
  })
})

describe("ajustes de la junta", () => {
  useBoard()

  it("los secretos y el logo no salen con el resto de los ajustes", async () => {
    await setSettings({ certificate: "x", certificatePassword: "x", csc: "x", logo: "x" })
    const current = await getSettings()
    expect(current).toMatchObject({ name: "Junta San Carlos", hasLogo: true, hasCertificate: true, hasCsc: true })
    for (const key of ["certificate", "certificatePassword", "csc", "logo"]) expect(current).not.toHaveProperty(key)
  })
  it("cada cambio queda en la auditoría, contado en palabras", async () => {
    await updateSettings(admin, { phone: "021555999", dueDays: 20 })
    const [row] = (await listAudit({ page: 1 })).rows
    expect(row).toMatchObject({ label: "Datos y reglas de la junta", user: "admin", text: "teléfono: de 021555123 a 021555999 · días para pagar: de 15 a 20" })
    await updateSettings(admin, { phone: "021555999" })
    expect(await getDb().$count(auditLog)).toBe(1)
  })
  it("lo que se aparta de la norma pide confirmarlo, diciendo cuál es", async () => {
    await expect(updateSettings(admin, { erssanRate: 300 })).rejects.toThrow(/2 %.*1614/)
    await expect(updateSettings(admin, { dueDays: 5 })).rejects.toThrow("10 días")
    await expect(updateSettings(admin, { lateGraceDays: 30 })).rejects.toThrow("20 días")
    await expect(updateSettings(admin, { warnInvoices: 1, cutInvoices: 1, cutNoticeDays: 3 })).rejects.toThrow(/3 facturas.*15 días/)
    await expect(updateSettings(admin, { dueDays: 5 })).rejects.toBeInstanceOf(ConfirmError)
    await updateSettings(admin, { dueDays: 5 }, true)
    expect((await getSettings()).dueDays).toBe(5)
  })
  it("pasar de exonerada a gravada avisa que lo emitido no cambia", async () => {
    await expect(updateSettings(admin, { vatRegime: "gravada" })).rejects.toThrow("ya emitidas no cambian")
    await updateSettings(admin, { vatRegime: "gravada" }, true)
    expect((await getSettings()).vatRegime).toBe("gravada")
  })

  it("el logo se guarda, cambia de versión y se puede sacar", async () => {
    await setLogo(admin, image("png", PNG))
    expect(await getLogo()).toEqual({ type: "image/png", data: PNG })
    const { logoVersion } = await getSettings()
    await setLogo(admin, image("jpeg", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(50)])))
    expect((await getSettings()).logoVersion).toBe(logoVersion + 1)
    await setLogo(admin, null)
    expect(await getLogo()).toBeNull()
  })
  it("no acepta un archivo que no sea PNG o JPEG, ni uno demasiado grande", async () => {
    const refused = [image("svg+xml", Buffer.from("<svg onload=alert(1)>")), image("png", Buffer.from("no es una imagen")), "https://ejemplo.com/logo.png"]
    for (const file of refused) await expect(setLogo(admin, file)).rejects.toThrow("PNG o JPG")
    await expect(setLogo(admin, image("png", Buffer.concat([PNG, Buffer.alloc(401 * 1024)])))).rejects.toThrow("400 KB")
  })
})

describe("acceso a SIFEN", () => {
  useBoard()
  const { p12, password } = testCertificate()

  it("guarda el certificado cifrado y lo devuelve listo para firmar", async () => {
    expect(await sifenConfig()).toBeNull()
    await saveSifenAccess(admin, { certificate: p12, password })
    expect(await sifenConfig()).toBeNull()
    await saveSifenAccess(admin, { csc: "ABCD0000000000000000000000000000", cscId: "0001" })
    expect(await sifenConfig()).toEqual({ p12, password, cscId: "0001", csc: "ABCD0000000000000000000000000000", production: false })
    const [row] = await getDb().select().from(settings)
    expect(JSON.stringify(row)).not.toContain(password)
    expect(row.certificate).not.toContain(p12.slice(0, 40))
  })
  it("si la contraseña no abre el certificado, no guarda ninguno de los dos", async () => {
    await expect(saveSifenAccess(admin, { certificate: p12, password: "otra" })).rejects.toThrow("contraseña")
    expect((await getSettings()).hasCertificate).toBe(false)
  })
  it("no se enciende el envío si falta algo, y dice qué", async () => {
    await expect(updateSettings(admin, { sifenSending: true }, true)).rejects.toThrow("certificado")
    await saveSifenAccess(admin, { certificate: p12, password, csc: "ABCD0000000000000000000000000000", cscId: "0001" })
    await setSettings({ activityCode: "" })
    await expect(updateSettings(admin, { sifenSending: true }, true)).rejects.toThrow("código de actividad")
    await setSettings({ activityCode: "36000" })
    await updateSettings(admin, { sifenSending: true }, true)
    expect((await getSettings()).sifenSending).toBe(true)
  })
  it("al quitar el acceso se apaga el envío", async () => {
    await saveSifenAccess(admin, { certificate: p12, password, csc: "ABCD0000000000000000000000000000", cscId: "0001" })
    await updateSettings(admin, { sifenSending: true }, true)
    await saveSifenAccess(admin, null)
    expect(await getSettings()).toMatchObject({ sifenSending: false, hasCertificate: false, hasCsc: false })
  })
})

describe("usuarios", () => {
  useBoard()

  it("entra con su contraseña, y su sesión se cierra cuando le cambian el rol", async () => {
    await createUser(admin, { username: "Lectora", name: "Ana", role: "lecturista", password: "una clave larga" })
    const { token, role } = await login("lectora", "una clave larga")
    expect(role).toBe("lecturista")
    const session = (await findSession(token))!
    expect(session).toMatchObject({ name: "Ana", role: "lecturista" })
    await updateUser(admin, session.id, { role: "operador", active: true })
    expect(await findSession(token)).toBeNull()
  })
  it("se bloquea después de cinco intentos, aunque el sexto sea correcto", async () => {
    await createUser(admin, { username: "ana", name: "Ana", role: "operador", password: "una clave larga" })
    for (let attempt = 0; attempt < 5; attempt++) await expect(login("ana", "mala")).rejects.toThrow("incorrectos")
    await expect(login("ana", "una clave larga")).rejects.toThrow("bloqueado")
  })
  it("no se repite un usuario, ni alguien se saca a sí mismo el acceso", async () => {
    await expect(createUser(admin, { username: "ADMIN", name: "Otro", role: "operador", password: "una clave larga" })).rejects.toThrow("ya existe")
    await expect(updateUser(admin, admin.id, { role: "operador", active: true })).rejects.toThrow("tu propio rol")
  })
  it("para cambiar la propia contraseña hace falta la actual", async () => {
    await createUser(admin, { username: "ana", name: "Ana", role: "operador", password: "una clave larga" })
    const [ana] = await getDb().select().from(users).where(eq(users.username, "ana"))
    await expect(changeOwnPassword(ana, "mala", "otra clave larga")).rejects.toThrow("actual")
    await changeOwnPassword(ana, "una clave larga", "otra clave larga")
    await login("ana", "otra clave larga")
  })
})

describe("instalación", () => {
  useBoard()
  it("crea la junta, quien la administra, el plan de cuentas y aranceles sin precio para completar", async () => {
    await clear()
    await createBoard({ name: "Junta Nueva", legalName: "JUNTA NUEVA", ruc: "80012345", dv: 0 }, { username: "Directora", name: "Eva", password: "una clave larga" })
    expect((await login("directora", "una clave larga")).role).toBe("administrador")
    expect(await getSettings()).toMatchObject({ name: "Junta Nueva", vatRegime: "exonerada", cutCharge: "nada", sifenSending: false, sifenProduction: false })
    await expect(createBoard({ name: "Otra", legalName: "OTRA", ruc: "80012345", dv: 0 }, { username: "x", name: "x", password: "una clave larga" })).rejects.toThrow("ya tiene una junta")
  })
})
