/** O estilo da janela "mensageiro". Um arquivo à parte para `mensageiro-html.ts` caber na leitura. */

/** Papel de parede próprio: traços leves de rede e conversa, na cor do texto da conversa. */
const PAPEL =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120' fill='none' stroke='%23888' stroke-opacity='.16' stroke-width='1.5'%3E%3Cpath d='M14 26a16 16 0 0 1 22 0M19 31a9 9 0 0 1 12 0M84 18h20v13H94l-5 5v-5h-5zM22 82l8-8 8 8v11H22zM78 84a9 9 0 1 0 18 0 9 9 0 1 0-18 0M87 79v5l4 2'/%3E%3Ccircle cx='25' cy='36' r='1.5'/%3E%3Cpath d='M56 56h8M60 52v8'/%3E%3C/svg%3E\")";

export const ESTILO_DO_MENSAGEIRO = `
:root{--acento:#1b8755;--acento-texto:#fff;--fundo:#efeae2;--barra:#fff;--texto:#111b21;--suave:#5b6b74;--linha:#dfe3e5;
--recebida:#fff;--enviada:#d9fdd3;--campo:#fff;--chip:#fff;--link:#0a66b7;--raio:12px;--fonte:Roboto,"Segoe UI",system-ui,sans-serif;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--fundo:#0b141a;--barra:#0b141a;--texto:#e9edef;--suave:#9aa8b0;--linha:#2a3942;
--recebida:#202c33;--enviada:#144d37;--campo:#202c33;--chip:#182229;--link:#6cc0f5}}
[data-sistema=ios]{--raio:18px;--fonte:-apple-system,"SF Pro Text",system-ui,sans-serif;--barra:#f6f6f6e6}
@media (prefers-color-scheme:dark){[data-sistema=ios]{--barra:#161717e6;--fundo:#0b0b0b}}
*{box-sizing:border-box}[hidden]{display:none!important}
html,body{margin:0;height:100%;overflow:hidden;background:var(--fundo)}
body{font:16px/1.35 var(--fonte);color:var(--texto);-webkit-text-size-adjust:100%}
button{font:inherit;color:inherit;border:0;background:none;padding:0;cursor:pointer;touch-action:manipulation}
button:focus-visible,textarea:focus-visible,input:focus-visible,main:focus-visible,a:focus-visible{outline:2px solid var(--link);outline-offset:-2px}
.simbolos{position:absolute}
.icone{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;display:block}
#webchat-app{position:relative;height:var(--altura,100dvh);max-width:900px;margin:0 auto;display:flex;flex-direction:column;background:var(--fundo) ${PAPEL}}
.cabecalho{display:flex;align-items:center;gap:10px;min-height:60px;padding:calc(6px + env(safe-area-inset-top)) 12px 6px;background:var(--barra);border-bottom:1px solid var(--linha);z-index:2}
.avatar{width:40px;height:40px;flex:none;border-radius:50%;overflow:hidden;display:grid;place-items:center;background:var(--acento);color:var(--acento-texto);font-weight:600}
.avatar img{width:100%;height:100%;object-fit:contain;background:#fff}
.marca{min-width:0;flex:1;display:flex;flex-direction:column}
.marca strong{font-size:17px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.marca span{font-size:13px;color:var(--suave);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.acao{width:44px;height:44px;flex:none;border-radius:50%;display:grid;place-items:center;color:var(--suave)}
main{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:10px 12px;display:flex;flex-direction:column;gap:2px}
main:before{content:"";margin-top:auto}
.data,.sistema{align-self:center;background:var(--chip);color:var(--suave);border-radius:8px;padding:5px 12px;margin:8px 0;font-size:12.5px;text-align:center;max-width:88%;box-shadow:0 1px .5px #0b141a22}
.sistema a{color:var(--link)}
.balao{position:relative;max-width:82%;padding:6px 9px 5px;border-radius:var(--raio);box-shadow:0 1px .5px #0b141a22;overflow-wrap:anywhere}
.balao.atendente{align-self:flex-start;background:var(--recebida)}
.balao.visitante{align-self:flex-end;background:var(--enviada)}
.balao.primeira{margin-top:8px}
[data-sistema=android] .primeira.atendente{border-top-left-radius:0}
[data-sistema=android] .primeira.visitante{border-top-right-radius:0}
[data-sistema=android] .primeira.atendente:before,[data-sistema=android] .primeira.visitante:before{content:"";position:absolute;top:0;border:8px solid transparent;border-bottom-width:0}
[data-sistema=android] .primeira.atendente:before{left:-8px;border-top-color:var(--recebida);border-left-width:8px;border-right-width:0}
[data-sistema=android] .primeira.visitante:before{right:-8px;border-top-color:var(--enviada);border-right-width:8px;border-left-width:0}
.corpo{white-space:pre-wrap}.corpo strong{font-weight:700;font-size:1.06em}.corpo a{color:var(--link)}
.pe{float:right;display:inline-flex;align-items:center;gap:3px;margin:6px 0 -2px 10px;font-size:11.5px;color:var(--suave)}
.pe .icone{width:16px;height:16px}
.repetir{display:block;clear:both;width:100%;min-height:32px;margin-top:4px;text-align:left;font-size:13px;color:#b3261e}
@media (prefers-color-scheme:dark){.repetir{color:#ffb4ab}}
.foto{display:block;width:min(280px,68vw);min-height:120px;border-radius:calc(var(--raio) - 4px);overflow:hidden;background:#8881}
.foto img,.balao video{display:block;width:100%;max-height:340px;object-fit:cover}
.balao video{width:min(280px,68vw);border-radius:8px;background:#000}
.arquivo{display:flex;align-items:center;gap:10px;width:min(280px,68vw);min-height:56px;padding:8px;border-radius:8px;background:#8882;text-align:left}
.arquivo .icone{flex:none}.arquivo span{min-width:0;flex:1}
.arquivo b{display:block;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.arquivo small,.pix small{color:var(--suave)}
.voz{display:flex;align-items:center;gap:6px;width:min(280px,68vw)}
.voz input{flex:1;min-width:0;height:32px;accent-color:var(--acento)}
.voz .tempo{font-size:12px;color:var(--suave);min-width:32px}
.voz .ritmo{min-width:40px;height:28px;border-radius:14px;background:#8883;font-size:13px;font-weight:600}
.pix{width:min(300px,72vw)}
.pix .resumo{margin:-1px -4px 0;padding:8px 10px;border-radius:calc(var(--raio) - 5px);background:#8881}
.pix .resumo>*+*{margin:8px 0 0;padding-top:8px;border-top:1px dashed #8886}
.pix p{display:flex;justify-content:space-between;align-items:center;gap:12px}
.pix p.item{display:block}.pix p.item small{display:block}
.pix .total{font-size:17px}.pix .total b{font-weight:600;white-space:nowrap}
.pix .selo{padding:3px 10px;border-radius:5px;background:#077a6c;color:#fff;font-size:14px;font-weight:600}
.pix code{display:block;font-size:12px;color:var(--suave);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin:4px 0}
.pix button{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:44px;color:var(--link);font-weight:600;border-top:1px solid #8884}
.opcoes{align-self:flex-start;width:min(318px,82%);display:grid;gap:3px;margin-top:2px}
.opcoes button{min-height:44px;padding:8px 12px;border-radius:var(--raio);background:var(--recebida);color:var(--link);font-weight:500;box-shadow:0 1px .5px #0b141a22}
#descer{position:absolute;right:12px;bottom:84px;background:var(--chip);box-shadow:0 1px 3px #0005;z-index:2}
#aviso-curto{position:absolute;left:12px;right:12px;bottom:84px;margin:0 auto;width:fit-content;max-width:calc(100% - 24px);padding:10px 14px;border-radius:10px;background:#1f2c34;color:#fff;font-size:14px;z-index:5}
.rodape{padding:6px 8px calc(6px + env(safe-area-inset-bottom));z-index:2}
.compositor{display:flex;align-items:flex-end;gap:6px}
.campo{flex:1;min-width:0;display:flex;align-items:flex-end;min-height:48px;padding:2px 4px;border-radius:24px;background:var(--campo);box-shadow:0 1px 1px #0b141a22}
.campo textarea{flex:1;min-width:0;max-height:132px;padding:11px 6px;border:0;background:none;color:inherit;font:inherit;line-height:22px;resize:none;outline:0}
.campo textarea::placeholder{color:var(--suave);opacity:1}
#gravar,#enviar,#enviar-audio,#enviar-arquivo{width:48px;height:48px;background:var(--acento);color:var(--acento-texto)}
#anexar-ios{display:none}
[data-sistema=ios] .cabecalho{backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px)}
[data-sistema=ios] .rodape{background:var(--barra);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px)}
[data-sistema=ios] #anexar-ios{display:grid;color:var(--texto)}
[data-sistema=ios] #anexar,[data-sistema=ios] #emojis{display:none}
[data-sistema=ios] .campo{min-height:40px;padding:0 0 0 8px;border-radius:20px;box-shadow:none;border:1px solid var(--linha)}
[data-sistema=ios] .campo textarea{padding:8px 6px}
[data-sistema=ios] .campo .acao{height:38px}
[data-sistema=ios] #gravar{background:none;color:var(--texto);width:44px;height:44px}
[data-sistema=ios] #enviar,[data-sistema=ios] #enviar-audio,[data-sistema=ios] #enviar-arquivo{width:40px;height:40px;margin:0 2px}
.gravador{align-items:center}.gravador .campo{align-items:center;gap:10px;padding:0 16px;min-height:48px}
.ponto{width:10px;height:10px;border-radius:50%;background:#d93025;animation:piscar 1.2s infinite}
.gravando{color:var(--suave)}
@keyframes piscar{50%{opacity:.2}}
@media (prefers-reduced-motion:reduce){.ponto{animation:none}}
.painel{margin-top:6px;padding:12px;border-radius:16px;background:var(--campo)}
.anexos{display:flex;justify-content:space-around}
.anexos button{display:flex;flex-direction:column;align-items:center;gap:6px;min-width:84px;padding:6px;font-size:13px}
.anexos .icone{width:52px;height:52px;padding:13px;border-radius:50%;color:#fff;background:#6a4fc4}
.anexos #galeria .icone{background:#b83a70}.anexos #camera-do-painel .icone{background:#b3412c}
.emojis{display:grid;grid-template-columns:repeat(auto-fill,minmax(44px,1fr));max-height:190px;overflow-y:auto}
.emojis button{height:44px;font-size:26px}
.rapidas{display:flex;flex-wrap:wrap;gap:6px;padding-bottom:6px}
.rapidas button{min-height:40px;padding:6px 14px;border-radius:20px;background:var(--chip);color:var(--link);box-shadow:0 1px 1px #0b141a22}
.cartao{padding:14px;border-radius:16px;background:var(--campo);max-height:70dvh;overflow-y:auto}
.cartao p{margin:0 0 10px;font-size:14px;color:var(--suave)}.cartao p a{color:var(--link)}
.cartao label{display:block;font-size:14px;margin-bottom:10px}
.cartao input{display:block;width:100%;min-height:44px;margin-top:4px;padding:8px 12px;font:inherit;color:inherit;background:none;border:1px solid var(--suave);border-radius:10px}
.cartao .erro{display:block;color:#b3261e;font-size:13px}
@media (prefers-color-scheme:dark){.cartao .erro{color:#ffb4ab}}
.cartao button{width:100%;min-height:48px;border-radius:24px;background:var(--acento);color:var(--acento-texto);font-weight:600}
.tela-cheia{position:absolute;inset:0;z-index:10;display:flex;flex-direction:column;background:#0b141a;color:#fff;padding:env(safe-area-inset-top) 8px calc(8px + env(safe-area-inset-bottom))}
.tela-cheia>.acao{color:#fff}
.tela-cheia .conteudo{flex:1;min-height:0;display:grid;place-items:center;padding:8px;text-align:center}
.tela-cheia img,.tela-cheia video{max-width:100%;max-height:100%;object-fit:contain;min-height:0}
.tela-cheia .icone{margin:auto}
@media (max-width:640px){
body{font-size:18px}
.marca strong{font-size:18.5px}.marca span{font-size:14.5px}
.balao{max-width:86%}
.pe{font-size:13px}.data,.sistema{font-size:14px}
.pix .total{font-size:19px}.pix .selo{font-size:15.5px}.pix code{font-size:13.5px}
.voz .tempo{font-size:13.5px}.repetir,.anexos button,.cartao .erro{font-size:14.5px}
.cartao p,.cartao label,#aviso-curto{font-size:15.5px}
}
`;
