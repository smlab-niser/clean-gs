// Static calibrated-view Gaussian preview. DC color and bounded samples are visualization only.
export class ComparisonViewer{
  constructor(canvas){
    this.canvas=canvas;this.gl=canvas.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:true});
    if(!this.gl)throw Error('WebGL 2 is unavailable. Cleanup and PLY download still work.');
    const gl=this.gl;
    const vertex=`#version 300 es
      precision highp float;
      layout(location=0) in vec2 corner;
      layout(location=1) in vec2 center;
      layout(location=2) in vec3 chol;
      layout(location=3) in vec4 color;
      uniform vec2 resolution;
      out vec2 position; out vec4 rgba;
      void main(){position=corner*3.33;rgba=color;
        vec2 delta=vec2(chol.x*position.x,chol.y*position.x+chol.z*position.y);
        vec2 p=(center+delta)/resolution;
        gl_Position=vec4(p.x*2.0-1.0,1.0-p.y*2.0,0.0,1.0);
      }`;
    const fragment=`#version 300 es
      precision highp float;in vec2 position;in vec4 rgba;out vec4 outputColor;
      void main(){float alpha=min(.999,rgba.a*exp(-.5*dot(position,position)));if(alpha<1.0/255.0)discard;outputColor=vec4(clamp(rgba.rgb,0.0,1.0)*alpha,alpha);}`;
    const shader=(kind,source)=>{const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error('Gaussian preview shader could not compile.');return s;};
    this.program=gl.createProgram();const vs=shader(gl.VERTEX_SHADER,vertex),fs=shader(gl.FRAGMENT_SHADER,fragment);
    gl.attachShader(this.program,vs);gl.attachShader(this.program,fs);gl.linkProgram(this.program);gl.deleteShader(vs);gl.deleteShader(fs);
    if(!gl.getProgramParameter(this.program,gl.LINK_STATUS))throw Error('Gaussian preview shader could not link.');
    this.vao=gl.createVertexArray();gl.bindVertexArray(this.vao);
    this.quad=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.quad);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    this.buffers=[gl.createBuffer(),gl.createBuffer()];this.split=50;
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();canvas.dispatchEvent(new CustomEvent('preview-error',{detail:'Preview graphics context was lost. Cleanup and download remain available.'}));});
  }
  set(before,after){
    this.frames=[before,after];const gl=this.gl;
    for(let i=0;i<2;i++){gl.bindBuffer(gl.ARRAY_BUFFER,this.buffers[i]);gl.bufferData(gl.ARRAY_BUFFER,this.frames[i].data,gl.STATIC_DRAW);}
    this.canvas.width=before.width;this.canvas.height=before.height;this.draw();
  }
  draw(split=this.split){
    this.split=split;if(!this.frames)return;const gl=this.gl,w=this.canvas.width,h=this.canvas.height;
    gl.useProgram(this.program);gl.bindVertexArray(this.vao);gl.uniform2f(gl.getUniformLocation(this.program,'resolution'),w,h);gl.viewport(0,0,w,h);gl.disable(gl.SCISSOR_TEST);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);gl.enable(gl.SCISSOR_TEST);
    const boundary=Math.round(w*split/100);
    for(let i=0;i<2;i++){
      gl.scissor(i?boundary:0,0,i?w-boundary:boundary,h);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffers[i]);
      for(const [location,size,offset] of [[1,2,0],[2,3,8],[3,4,20]]){gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,size,gl.FLOAT,false,36,offset);gl.vertexAttribDivisor(location,1);}
      gl.drawArraysInstanced(gl.TRIANGLES,0,6,this.frames[i].data.length/9);
    }gl.disable(gl.SCISSOR_TEST);
  }
  dispose(){const gl=this.gl;this.buffers.forEach(b=>gl.deleteBuffer(b));gl.deleteBuffer(this.quad);gl.deleteVertexArray(this.vao);gl.deleteProgram(this.program);}
}
