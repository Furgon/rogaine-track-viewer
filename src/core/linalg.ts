/** Solves the linear least-squares problem rows·x ≈ rhs via normal equations. */
export function solveLeastSquares(rows: number[][], rhs: number[]): number[] {
  const n = rows[0].length;
  const ata = Array.from({ length: n }, () => Array.from({ length: n }, () => 0));
  const atb = Array.from({ length: n }, () => 0);
  rows.forEach((row, k) => {
    for (let i = 0; i < n; i++) {
      atb[i] += row[i] * rhs[k];
      for (let j = 0; j < n; j++) ata[i][j] += row[i] * row[j];
    }
  });
  return solveSquare(ata, atb);
}

/** Gaussian elimination with partial pivoting. Throws on a singular system. */
export function solveSquare(matrix: number[][], vector: number[]): number[] {
  const n = vector.length;
  const m = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    }
    if (Math.abs(m[pivot][col]) < 1e-12) throw new Error('singular system');
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r][col] / m[col][col];
      for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}
