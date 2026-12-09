import sys, json, subprocess, collections
# usage: resolve-manifest.py <path> ; run inside the merging worktree: takes :2 (ours) and :3 (theirs) from the index
def load(stage, p):
    return json.loads(subprocess.check_output(['git','show',f':{stage}:{p}']), object_pairs_hook=collections.OrderedDict)
def ver(v): return tuple(int(x) for x in v.split('.'))
for p in sys.argv[1:]:
    a, b = load(2, p), load(3, p)
    hi, lo = (a, b) if ver(a['version']) >= ver(b['version']) else (b, a)
    out = collections.OrderedDict(hi)
    if ver(a['version']) == ver(b['version']) and json.dumps(a, sort_keys=True) != json.dumps(b, sort_keys=True):
        print('SAME VERSION, DIFFERENT CONTENT', p, a['version']); sys.exit(2)
    # sdk floor: the higher
    if 'sdk' in a and 'sdk' in b:
        out['sdk'] = a['sdk'] if ver(a['sdk'].lstrip('^')) >= ver(b['sdk'].lstrip('^')) else b['sdk']
    ch = collections.OrderedDict()
    keys = list(hi['changelog'].keys()) + [k for k in lo['changelog'] if k not in hi['changelog']]
    keys.sort(key=ver, reverse=True)
    for k in keys:
        lines = list(hi['changelog'].get(k, []))
        for l in lo['changelog'].get(k, []):
            if l not in lines:
                sdk_idx = next((i for i, x in enumerate(lines) if x.startswith('Demande le SDK')), len(lines))
                lines.insert(sdk_idx, l)
        ch[k] = lines
    out['changelog'] = ch
    open(p, 'w').write(json.dumps(out, ensure_ascii=False, indent=2) + '\n')
    print('resolved', p, out['version'])
