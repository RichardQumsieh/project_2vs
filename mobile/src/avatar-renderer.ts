import { lookAt, multiply, perspective, type Mat4 } from "../../frontend/lib/avatar/mat4";
import {
  mobileAvatarGroupMatrix,
  type MobileAvatarPose,
} from "./avatar-motion";
import type { AvatarMesh, AvatarModel } from "./avatar-model";

type GlContext = WebGLRenderingContext & {
  endFrameEXP?: () => void;
};

type BufferedMesh = {
  mesh: AvatarMesh;
  position: WebGLBuffer;
  normal: WebGLBuffer;
  color: WebGLBuffer;
  index: WebGLBuffer;
};

export type MobileAvatarRenderer = {
  draw: (
    pose: MobileAvatarPose,
    width: number,
    height: number,
    yawOffset?: number,
    moveX?: number,
    moveZ?: number,
  ) => void;
  dispose: () => void;
};

const VERTEX_SHADER = `
attribute vec3 position;
attribute vec3 normal;
attribute vec3 color;
uniform mat4 model;
uniform mat4 mvp;
varying vec3 vNormal;
varying vec3 vColor;
varying vec3 vWorldPosition;
void main() {
  vec4 worldPosition = model * vec4(position, 1.0);
  vNormal = normalize(mat3(model) * normal);
  vColor = color;
  vWorldPosition = worldPosition.xyz;
  gl_Position = mvp * vec4(position, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
varying vec3 vNormal;
varying vec3 vColor;
varying vec3 vWorldPosition;
uniform vec3 lightDirection;
uniform vec3 eyePosition;
void main() {
  vec3 n = normalize(vNormal);
  vec3 l = normalize(lightDirection);
  vec3 v = normalize(eyePosition - vWorldPosition);
  float diffuse = max(dot(n, l), 0.0);
  float wrapLight = max((dot(n, l) + 0.38) / 1.38, 0.0);
  float highlight = pow(max(dot(n, normalize(l + v)), 0.0), 28.0) * 0.18;
  float rim = pow(1.0 - max(dot(n, v), 0.0), 2.4) * 0.12;
  vec3 warmLight = vec3(1.0, 0.88, 0.76);
  vec3 coolRim = vec3(0.58, 0.72, 1.0);
  vec3 base = vColor * (0.32 + wrapLight * 0.7 + diffuse * 0.14);
  vec3 shaded = base + warmLight * highlight + coolRim * rim;
  gl_FragColor = vec4(clamp(shaded, 0.0, 1.0), 1.0);
}
`;

function compileShader(gl: GlContext, type: number, source: string): WebGLShader {
  const result = gl.createShader(type);
  if (!result) throw new Error("Could not allocate a mobile avatar shader.");
  gl.shaderSource(result, source);
  gl.compileShader(result);
  if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(result) || "Unknown shader compilation error.";
    gl.deleteShader(result);
    throw new Error(message);
  }
  return result;
}

function allocateBuffer(gl: GlContext, target: number, data: Float32Array | Uint16Array): WebGLBuffer {
  const buffer = gl.createBuffer();
  if (!buffer) throw new Error("Could not allocate a mobile avatar mesh buffer.");
  const bytes = new Uint8Array(data.byteLength);
  bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  gl.bindBuffer(target, buffer);
  gl.bufferData(target, bytes.buffer, gl.STATIC_DRAW);
  return buffer;
}

export function createMobileAvatarRenderer(gl: GlContext, model: AvatarModel): MobileAvatarRenderer {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!program) throw new Error("Could not allocate the mobile avatar renderer.");
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.bindAttribLocation(program, 0, "position");
  gl.bindAttribLocation(program, 1, "normal");
  gl.bindAttribLocation(program, 2, "color");
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) || "Could not link the mobile avatar renderer.";
    gl.deleteProgram(program);
    throw new Error(message);
  }

  const modelLocation = gl.getUniformLocation(program, "model");
  const mvpLocation = gl.getUniformLocation(program, "mvp");
  const lightLocation = gl.getUniformLocation(program, "lightDirection");
  const eyeLocation = gl.getUniformLocation(program, "eyePosition");
  if (!modelLocation || !mvpLocation || !lightLocation || !eyeLocation) {
    gl.deleteProgram(program);
    throw new Error("The mobile avatar shader is missing a required uniform.");
  }
  const meshes: BufferedMesh[] = [];
  try {
    for (const mesh of model.meshes) {
      meshes.push({
        mesh,
        position: allocateBuffer(gl, gl.ARRAY_BUFFER, mesh.positions),
        normal: allocateBuffer(gl, gl.ARRAY_BUFFER, mesh.normals),
        color: allocateBuffer(gl, gl.ARRAY_BUFFER, mesh.colors),
        index: allocateBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, mesh.indices),
      });
    }
  } catch (error) {
    for (const buffers of meshes) {
      gl.deleteBuffer(buffers.position);
      gl.deleteBuffer(buffers.normal);
      gl.deleteBuffer(buffers.color);
      gl.deleteBuffer(buffers.index);
    }
    gl.deleteProgram(program);
    throw error;
  }

  const positionLocation = gl.getAttribLocation(program, "position");
  const normalLocation = gl.getAttribLocation(program, "normal");
  const colorLocation = gl.getAttribLocation(program, "color");

  return {
    draw(pose, width, height, yawOffset = 0, moveX = 0, moveZ = 0) {
      const aspect = width / Math.max(1, height);
      const projection = perspective((37 * Math.PI) / 180, aspect, 0.1, 24);
      const eye: [number, number, number] = [0, 1.15, 3.15];
      const view = lookAt(eye, [0, 0.92, 0], [0, 1, 0]);
      const viewProjection = multiply(projection, view);
      const renderPose = {
        ...pose,
        rootX: pose.rootX + moveX,
        rootZ: pose.rootZ + moveZ,
        bodyRotY: pose.bodyRotY + yawOffset,
      };

      gl.viewport(0, 0, width, height);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(program);
      gl.uniform3f(lightLocation, -0.5, 0.85, 1.0);
      gl.uniform3f(eyeLocation, eye[0], eye[1], eye[2]);

      for (const buffers of meshes) {
        const modelMatrix = mobileAvatarGroupMatrix(buffers.mesh.group, renderPose, model);
        const mvp: Mat4 = multiply(viewProjection, modelMatrix);
        gl.uniformMatrix4fv(modelLocation, false, modelMatrix);
        gl.uniformMatrix4fv(mvpLocation, false, mvp);

        gl.bindBuffer(gl.ARRAY_BUFFER, buffers.position);
        gl.enableVertexAttribArray(positionLocation);
        gl.vertexAttribPointer(positionLocation, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers.normal);
        gl.enableVertexAttribArray(normalLocation);
        gl.vertexAttribPointer(normalLocation, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers.color);
        gl.enableVertexAttribArray(colorLocation);
        gl.vertexAttribPointer(colorLocation, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.index);
        gl.drawElements(gl.TRIANGLES, buffers.mesh.indices.length, gl.UNSIGNED_SHORT, 0);
      }
    },
    dispose() {
      for (const buffers of meshes) {
        gl.deleteBuffer(buffers.position);
        gl.deleteBuffer(buffers.normal);
        gl.deleteBuffer(buffers.color);
        gl.deleteBuffer(buffers.index);
      }
      gl.deleteProgram(program);
    },
  };
}
