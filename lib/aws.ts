/**
 * Si el sistema corre en AWS, donde los servidores aparecen y desaparecen según el uso, se congelan entre pedidos y cortan a los 60 segundos.
 * Se decide al compilar, en `next.config.mjs`.
 */
export const onAws = () => Boolean(process.env.EN_AWS)
