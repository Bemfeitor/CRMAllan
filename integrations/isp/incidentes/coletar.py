"""Sondas HTTPS de catálogo fixo. Nenhuma entrada do chat é utilizada."""
import concurrent.futures as futures
import http.client,ssl,socket,ipaddress,json,time,os,sys,collections
from pathlib import Path
ROOT=Path(__file__).resolve().parent
CTX=ssl.create_default_context()
class Publico(http.client.HTTPSConnection):
    def connect(self):
        for af,typ,proto,_,addr in socket.getaddrinfo(self.host,443,type=socket.SOCK_STREAM):
            ip=ipaddress.ip_address(addr[0])
            if not ip.is_global or ip.is_multicast or ip.is_reserved:continue
            try:
                with socket.socket(af,typ,proto) as s:
                    s.settimeout(5)
                    s.connect(addr)
                    self.sock=CTX.wrap_socket(s,server_hostname=self.host)
                    return
            except ssl.SSLError:raise
            except OSError:continue
        raise ConnectionError()

def consulta(host,feed=False):
    if feed and host=='status.zoom.us':host='www.zoomstatus.com'
    if feed and host=='status.roblox.com':return 'indisponivel'
    c=Publico(host,443,timeout=5,context=CTX)
    try:
        c.request("GET","/api/v2/summary.json" if feed else "/",headers={"User-Agent":"PrataTelecom/1.0 (availability monitor)","Connection":"close","Accept":"application/json" if feed else "text/html"})
        r=c.getresponse()
        if feed:
            if r.status!=200:return 'indisponivel'
            d=json.loads(r.read(900000))
            level=d.get("status",{}).get("indicator")
            if d.get('incidents') or level in ('minor','major','critical'):return 'incidente'
            if level=='maintenance' or any(x.get('status')=='in_progress' for x in d.get('scheduled_maintenances',[])):return 'manutencao'
            return 'normal' if level=='none' else 'indisponivel'
        if 200<=r.status<400:return 'ok'
        return 'falha' if r.status in (500,502,503,504) else 'incerto'
    except ssl.SSLError:
        return 'indisponivel' if feed else 'incerto'
    except (OSError,ValueError,http.client.HTTPException,TypeError,AttributeError):
        return 'indisponivel' if feed else 'falha'
    finally:c.close()

def main():
    os.umask(0o077)
    file=ROOT/'atual.json'
    catalogo=json.loads((ROOT/'servicos.json').read_text())
    assert len(catalogo)==len({x['id'] for x in catalogo})==50
    old={}
    if file.exists():
        prev=json.loads(file.read_text())
        if 0<time.time()-prev['hora']<720:old={x['id']:x for x in prev['itens']}
    def medir(x):
        start=time.monotonic()
        a=consulta(x['host'])
        ms=int((time.monotonic()-start)*1000)
        anterior=old.get(x['id'],{})
        n=anterior.get('sequencia',0)+1 if a==anterior.get('acesso') else 1
        oficial=consulta(x['status'],True) if x['status'] and sys.argv[1]=='vps' else 'ausente'
        return dict(id=x['id'],acesso=a,sequencia=n,oficial=oficial,ms=ms)
    t=int(time.time())
    with futures.ThreadPoolExecutor(5) as pool:items=list(pool.map(medir,catalogo))
    tmp=file.with_suffix('.tmp')
    tmp.write_text(json.dumps(dict(hora=t,itens=items),separators=(',',':')))
    os.replace(tmp,file)
    print(collections.Counter(x['acesso'] for x in items),[(x['id'],x['oficial']) for x in items if x['oficial']!='ausente'])
if __name__=='__main__':main()
