"use client"

import { useRouter } from "next/navigation"
import { SearchField, type Option } from "@/components/search-field"

/** Busca una conexión y abre la pantalla con ella elegida. */
export function AccountPicker({ value, path }: { value: Option | null; path: string }) {
  const router = useRouter()
  return <div className="form-grid"><SearchField key={value?.value} name="cuenta" label="¿A quién se le cobra?" url="/buscar" value={value} wide focus={!value} placeholder="Nombre, N.º de cuenta, documento o medidor" onPick={(option) => { if (option) router.replace(`${path}?cuenta=${option.value}`, { scroll: false }) }} /></div>
}
