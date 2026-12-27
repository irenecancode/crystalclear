/** The hand-brushed name, with Crystal's face unless `face` is off. `size` is the height in pixels. */
export function Logo({ size = 64, face = true }: { size?: number; face?: boolean }) {
  return (
    <span className="logo" style={{ fontSize: size }}>
      {face && <img src="/crystal.webp" width={size} height={size} alt="" />}
      <span>Crystal Clear</span>
    </span>
  );
}
