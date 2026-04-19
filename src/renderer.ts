import { buildFragmentSrc, VERTEX_SRC } from './shaders';
import type { ReferenceOrbit } from './perturbation';

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error(`Shader compile error:\n${gl.getShaderInfoLog(sh)}\n\nSource:\n${src}`);
  }
  return sh;
}

function linkProgram(gl: WebGL2RenderingContext, vs: WebGLShader, fs: WebGLShader): WebGLProgram {
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

export class Renderer {
  private gl: WebGL2RenderingContext;
  private program!: WebGLProgram;
  private orbitTex: WebGLTexture;
  private maxIter: number;

  // uniform locations
  private uOrbit!:      WebGLUniformLocation;
  private uOrbitLen!:   WebGLUniformLocation;
  private uResolution!: WebGLUniformLocation;
  private uScale!:      WebGLUniformLocation;
  private uRefOffset!:  WebGLUniformLocation;

  constructor(canvas: HTMLCanvasElement, maxIter: number) {
    const gl = canvas.getContext('webgl2', { antialias: false, depth: false });
    if (!gl) throw new Error('WebGL 2 not supported');
    this.gl = gl;
    this.maxIter = maxIter;

    this.orbitTex = gl.createTexture()!;
    this.buildProgram(maxIter);
    this.buildQuad();
  }

  private buildProgram(maxIter: number) {
    const gl = this.gl;
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, buildFragmentSrc(maxIter));
    this.program = linkProgram(gl, vs, fs);

    this.uOrbit      = gl.getUniformLocation(this.program, 'u_orbit')!;
    this.uOrbitLen   = gl.getUniformLocation(this.program, 'u_orbitLen')!;
    this.uResolution = gl.getUniformLocation(this.program, 'u_resolution')!;
    this.uScale      = gl.getUniformLocation(this.program, 'u_scale')!;
    this.uRefOffset  = gl.getUniformLocation(this.program, 'u_refOffset')!;
  }

  private buildQuad() {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1,  1, -1,  -1,  1,
       1, -1,  1,  1,  -1,  1,
    ]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.program, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  }

  uploadOrbit(orbit: ReferenceOrbit) {
    const gl = this.gl;
    // texture width = maxIter+1 so index i+1 is always valid
    const texW = this.maxIter + 1;

    // We store interleaved Zr, Zi per texel using RG32F
    const texData = new Float32Array(texW * 2);
    const copyLen = Math.min(orbit.data.length, texData.length);
    texData.set(orbit.data.subarray(0, copyLen));

    gl.bindTexture(gl.TEXTURE_2D, this.orbitTex);
    gl.texImage2D(
      gl.TEXTURE_2D, 0,
      gl.RG32F,        // internal format
      texW, 1, 0,      // width, height, border
      gl.RG,           // format
      gl.FLOAT,        // type
      texData,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  render(orbitLen: number, scale: number, refOffsetX = 0, refOffsetY = 0) {
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    gl.viewport(0, 0, canvas.width, canvas.height);

    gl.useProgram(this.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.orbitTex);
    gl.uniform1i(this.uOrbit, 0);
    gl.uniform1i(this.uOrbitLen, orbitLen);
    gl.uniform2f(this.uResolution, canvas.width, canvas.height);
    gl.uniform1f(this.uScale, scale);
    gl.uniform2f(this.uRefOffset, refOffsetX, refOffsetY);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  resize(w: number, h: number) {
    const canvas = this.gl.canvas as HTMLCanvasElement;
    canvas.width  = w;
    canvas.height = h;
  }
}
