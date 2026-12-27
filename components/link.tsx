import NextLink from "next/link"

/**
 * El enlace de Next sin pedir de antemano lo que se ve en pantalla. Acá todas las páginas dependen de la base: eso no adelanta nada,
 * y una lista de cuentas haría un pedido por fila. En AWS los pedidos se cuentan.
 */
export default function Link(props: React.ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={false} {...props} />
}
