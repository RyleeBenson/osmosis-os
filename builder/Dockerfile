# The sealed computer the builder agent works in. It has no network at all when it runs, so everything is baked in.
# Build: docker build -t ops-builder:local builder
FROM node:24-bookworm-slim
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
WORKDIR /kit
COPY kit/package.json ./
# What tells two things in one photo apart, when a lift took them for one: SAM 2.1 small (Apache-2.0, github.com/facebookresearch/sam2), 183 MB.
# What lifts a photo's subject off its background: IS-Net, general use (model repository MIT; original code Apache-2.0, github.com/xuebinqin/DIS), about 1.1 GB of memory and 3 seconds.
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
RUN npm install --omit=dev --no-audit --no-fund \
 && rm -rf node_modules/onnxruntime-node/bin/napi-v*/darwin node_modules/onnxruntime-node/bin/napi-v*/win32 \
 && node -e "fetch('https://huggingface.co/imgly/isnet-general-onnx/resolve/440dea96dd4a3b06bbbf5abec3e26569dd7ec49f/onnx/model.onnx').then(r=>r.arrayBuffer()).then(b=>require('fs').writeFileSync('cut.onnx',Buffer.from(b)))" \
 && echo 'cc2c9f5c1751b9737cb81e708ff0c5e9542c2205daed22418a4fd2ab5d4c481a  cut.onnx' | sha256sum -c \
 && node -e "(async()=>{const fs=require('fs');fs.mkdirSync('apart');for(const n of ['vision_encoder.onnx','vision_encoder.onnx_data','prompt_encoder_mask_decoder.onnx','prompt_encoder_mask_decoder.onnx_data']){const r=await fetch('https://huggingface.co/onnx-community/sam2.1-hiera-small-ONNX/resolve/e0218acf80c8609ba2c7e53ef9666927653193fa/onnx/'+n);if(!r.ok)throw new Error(n+' '+r.status);fs.writeFileSync('apart/'+n,Buffer.from(await r.arrayBuffer()))}})()" \
 && echo '260fd1f0a34e72a3dc79a739e563b4facc0ba75504818b433a1f808e66637456  apart/vision_encoder.onnx_data' | sha256sum -c \
 && echo 'f9e59a584ab8ced21fa812c211bc01084204db1c9e92a5ef4fb3a49972b4e864  apart/prompt_encoder_mask_decoder.onnx_data' | sha256sum -c \
 && npx playwright install --with-deps --only-shell chromium \
 && apt-get install -y --no-install-recommends util-linux perl fonts-inter ffmpeg \
 && rm -rf /var/lib/apt/lists/* /root/.npm /tmp/*
COPY kit/ ./
COPY jail.sh /usr/local/bin/jail
RUN chmod 755 /usr/local/bin/jail && useradd -u 1001 -d /work/out -s /usr/sbin/nologin maker \
 && mkdir -p /work/src /work/in /work/out && chown 1001:1001 /work/out && chmod 755 /work/src /work/in && chmod 700 /root && chmod -R a+rX,go-w /kit /opt/browsers
CMD ["sleep", "infinity"]
