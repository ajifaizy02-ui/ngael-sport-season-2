const corsHeaders = (origin, allowed) => ({
  "Access-Control-Allow-Origin": allowed === "*" ? "*" : origin,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
});

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = env.ALLOWED_ORIGIN || "";
    if (allowed && allowed !== "*" && origin !== allowed) {
      return new Response(JSON.stringify({success:false,message:"Origin tidak diizinkan."}), {
        status:403, headers:{"Content-Type":"application/json"}
      });
    }
    const headers = corsHeaders(origin, allowed || "*");
    if (request.method === "OPTIONS") return new Response(null,{status:204,headers});
    if (request.method !== "POST") return new Response(JSON.stringify({success:false,message:"Method tidak diizinkan."}),{status:405,headers:{...headers,"Content-Type":"application/json"}});
    if (!env.GAS_API_URL || !/^https:\/\/script\.google\.com\/macros\/s\//.test(env.GAS_API_URL)) {
      return new Response(JSON.stringify({success:false,message:"GAS_API_URL belum dikonfigurasi."}),{status:500,headers:{...headers,"Content-Type":"application/json"}});
    }
    try {
      const body = await request.text();
      if (body.length > 1000000) throw new Error("Request terlalu besar.");
      const parsed = JSON.parse(body);
      if (!parsed || typeof parsed.method !== "string" || !Array.isArray(parsed.args)) throw new Error("Format request tidak valid.");
      const upstream = await fetch(env.GAS_API_URL,{method:"POST",headers:{"Content-Type":"application/json"},body,redirect:"follow"});
      const text = await upstream.text();
      let data;
      try { data = JSON.parse(text); } catch { throw new Error("Apps Script tidak mengembalikan JSON. Pastikan deployment Web App sudah diperbarui."); }
      return new Response(JSON.stringify(data),{status:upstream.ok?200:502,headers:{...headers,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
    } catch (err) {
      return new Response(JSON.stringify({success:false,message:err.message || "Proxy error."}),{status:502,headers:{...headers,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
    }
  }
};
